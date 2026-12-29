/**
 * The one Provider the app mounts. It owns the API client, the query cache, its persistence, the
 * realtime connection and the sign-out sweep, so a feature calls `useMe()` and trusts the rest.
 */

import { type QueryClient, useIsRestoring, useQueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import type { ApiClientOptions, Endpoints } from "@yonder/api-client";
import { ApiClient, ApiError, createEndpoints, NetworkError } from "@yonder/api-client";
import type { MeResponse } from "@yonder/protocol";
import type { ReactNode, RefObject } from "react";
import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import { useSessionStore } from "../auth/session-store.ts";
import { createMemoryTokenStore } from "../auth/token-store.ts";
import { SESSION_LIFETIME_MS, WEB_SESSION_EXPIRY } from "../auth/web-session.ts";
import { RealtimeConnection } from "../realtime/connection.ts";
import { clearChatCache, openChatCache } from "../storage/chat-cache.ts";
import type { Storage } from "../storage/index.ts";
import { createDefaultStorage } from "../storage/index.ts";
import { CACHE_MAX_AGE_MS, CACHE_VERSION, createPersister, createQueryClient, dehydrateOptions } from "./client.ts";
import { keys } from "./keys.ts";

export interface DataProviderProps {
	backgroundTasks?: ApiClientOptions["backgroundTasks"];
	preview?: ApiClientOptions["preview"];
	/** Origin of the API: `""` on the web (same origin), the server address inside a shell. */
	baseUrl: string;
	appVersion: string;
	clientKind: "web" | "shell";
	/** A shell supplies keychain-backed storage for the refresh token. */
	refreshTokenStorage?: { get(): string | null; set(value: string | null): void | Promise<void> };
	/** Access-only session borrowed by an auxiliary shell window. */
	refreshAccessToken?: () => Promise<string | null>;
	/** Allow restoring a web refresh cookie before this local store has recorded a current session. */
	restoreUnmarkedWebSession?: boolean;
	/** A native shell may refresh its extension when the authenticated session rotates. */
	onSessionReady?: (client: ApiClient, queries: QueryClient) => void;
	/** Close auxiliary windows before the account changes. */
	onSessionChange?: () => void | Promise<void>;
	/** Override for tests. */
	storage?: Storage;
	children: ReactNode;
}

export interface DataContextValue {
	client: ApiClient;
	api: Endpoints;
	realtime: RealtimeConnection;
	storage: Storage;
	/** Immediately persist a confirmed message deletion. */
	flushQueryCache: () => void;
	clearQueryCache: () => void;
	/** Development only: drop the access token without touching the refresh credential. */
	expireAccessTokenForDev?: () => void;
	/** Drop every trace of the signed-in user: token, cache, stored preferences. */
	signOutLocal: () => Promise<void>;
	/** Replace the previous account's data with a newly authenticated session. */
	startSession: (session: { accessToken: string; refreshToken?: string; expiresIn?: number }) => Promise<void>;
}

const DataContext = createContext<DataContextValue | null>(null);

export function DataProvider({
	backgroundTasks,
	preview,
	baseUrl,
	appVersion,
	clientKind,
	refreshTokenStorage,
	refreshAccessToken,
	restoreUnmarkedWebSession = true,
	onSessionChange,
	onSessionReady,
	storage: injectedStorage,
	children,
}: DataProviderProps) {
	const storage = useMemo(() => injectedStorage ?? createDefaultStorage(), [injectedStorage]);
	const queryClient = useMemo(() => createQueryClient(), []);
	const persister = useMemo(() => createPersister(storage), [storage]);
	useEffect(() => {
		persister.activate();
		return () => persister.dispose();
	}, [persister]);
	const cancelBootstrap = useRef<(() => void) | undefined>(undefined);
	const clientParts = useMemo(() => {
		const realtime: RealtimeConnection = new RealtimeConnection({
			baseUrl,
			getAccessToken: () => client.accessToken,
			refreshSession: () => client.refreshSession({ throwOnUnavailable: true }),
		});
		const tokens = createMemoryTokenStore((firstToken) => {
			if (clientKind === "web") storage.set(WEB_SESSION_EXPIRY, String(Date.now() + SESSION_LIFETIME_MS));
			// Cached data may already have opened the app before it had an access token.
			if (firstToken && useSessionStore.getState().status === "signed-in") realtime.connect();
			onSessionReady?.(client, queryClient);
		});
		if (refreshTokenStorage) tokens.withRefreshStorage(refreshTokenStorage);
		const client = new ApiClient({
			...(backgroundTasks ? { backgroundTasks } : {}),
			...(preview ? { preview } : {}),
			baseUrl,
			tokens,
			clientKind,
			appVersion,
			...(refreshAccessToken ? { refreshAccessToken } : {}),
			onSessionLost: () => {
				cancelBootstrap.current?.();
				realtime.stop();
				void onSessionChange?.();
				void clearChatCache()
					.catch(() => true)
					.then((current) => {
						if (!current) persister.dispose("discard");
						else if (clientKind === "web") storage.set(WEB_SESSION_EXPIRY, "0");
					});
				queryClient.removeQueries({ queryKey: keys.memory.all() });
				queryClient.removeQueries({ queryKey: keys.agentCards.all() });
				useSessionStore.setState({ status: "signed-out", booting: false });
			},
		});
		return import.meta.env.DEV
			? { client, realtime, expireAccessTokenForDev: () => tokens.setAccessToken(null) }
			: { client, realtime };
	}, [
		backgroundTasks,
		preview,
		baseUrl,
		clientKind,
		appVersion,
		refreshTokenStorage,
		refreshAccessToken,
		onSessionChange,
		onSessionReady,
		queryClient,
		storage,
		persister,
	]);
	const { client, realtime } = clientParts;
	useEffect(() => {
		const stop = client.startSessionRenewal();
		const resume = () => client.renewSessionIfDue();
		window.addEventListener("online", resume);
		window.addEventListener("focus", resume);
		return () => {
			stop();
			window.removeEventListener("online", resume);
			window.removeEventListener("focus", resume);
		};
	}, [client]);

	const api = useMemo(() => createEndpoints(client), [client]);
	const pendingSignOut = useRef<Promise<void> | undefined>(undefined);

	const value = useMemo<DataContextValue>(
		() => ({
			...clientParts,
			api,
			storage,
			flushQueryCache: persister.flush,
			clearQueryCache: persister.resetSession,
			async startSession(session) {
				client.cancelBackgroundTasks();
				cancelBootstrap.current?.();
				await onSessionChange?.();
				await clearChatCache("login");
				persister.activate();
				realtime.stop();
				queryClient.clear();
				persister.resetSession();
				await client.setSession(session);
				useSessionStore.setState({ status: "signed-in", booting: false });
			},
			signOutLocal() {
				client.cancelBackgroundTasks();
				cancelBootstrap.current?.();
				// An explicit sign-out and the realtime revocation can arrive together.
				pendingSignOut.current ??= Promise.resolve()
					.then(async () => {
						await onSessionChange?.();
						const current = await clearChatCache();
						if (!current) persister.dispose("discard");
						await client.clearTokens();
						if (current && clientKind === "web") storage.set(WEB_SESSION_EXPIRY, "0");
						realtime.stop();
						queryClient.clear();
						if (current) persister.resetSession();
						useSessionStore.setState({ status: "signed-out", booting: false });
					})
					.finally(() => {
						pendingSignOut.current = undefined;
					});
				return pendingSignOut.current;
			},
		}),
		[clientParts, client, clientKind, api, realtime, storage, queryClient, persister, onSessionChange],
	);

	return (
		<DataContext.Provider value={value}>
			<PersistQueryClientProvider
				client={queryClient}
				persistOptions={{
					persister,
					maxAge: CACHE_MAX_AGE_MS,
					buster: CACHE_VERSION,
					dehydrateOptions,
				}}
			>
				<SessionBootstrapper
					cancelBootstrap={cancelBootstrap}
					web={clientKind === "web"}
					refreshTokenStorage={refreshTokenStorage}
					restoreUnmarkedWebSession={restoreUnmarkedWebSession}
				/>
				{children}
			</PersistQueryClientProvider>
		</DataContext.Provider>
	);
}

/**
 * Identify a prior session from platform storage before checking it with the server.
 * This lets the existing cache open for returning users while offline.
 */
function SessionBootstrapper({
	cancelBootstrap,
	web,
	refreshTokenStorage,
	restoreUnmarkedWebSession,
}: {
	cancelBootstrap: RefObject<(() => void) | undefined>;
	web: boolean;
	refreshTokenStorage: DataProviderProps["refreshTokenStorage"];
	restoreUnmarkedWebSession: boolean;
}) {
	const { client, storage } = useData();
	const queryClient = useQueryClient();
	const restoring = useIsRestoring();
	useEffect(() => {
		if (restoring) return;
		// Bind even an idle tab before it restores an offline profile or attempts a refresh.
		void openChatCache().catch(() => {});
		let expires = web ? storage.get(WEB_SESSION_EXPIRY) : null;
		if (web && !restoreUnmarkedWebSession && !(Number(expires) > Date.now())) {
			useSessionStore.setState({ status: "signed-out", booting: false });
			return;
		}
		if (web && expires === null) {
			// Earlier versions already persist the authenticated profile.
			const profile = queryClient.getQueryState<MeResponse>(keys.me());
			if (profile?.data?.member?.id) {
				expires = String(profile.dataUpdatedAt + SESSION_LIFETIME_MS);
				storage.set(WEB_SESSION_EXPIRY, expires);
			}
		}
		// A cached profile or keychain credential cannot prove preview eligibility.
		const known =
			!client.requiresPreviewApproval && (web ? Number(expires) > Date.now() : Boolean(refreshTokenStorage?.get()));
		useSessionStore.setState(known ? { status: "signed-in", booting: false } : { status: "unknown", booting: true });
		let cancelled = false;
		const finishWaiting = () => {
			if (!cancelled && useSessionStore.getState().status === "unknown") useSessionStore.setState({ booting: false });
		};
		// Bound the visible wait without interrupting a cookie rotation already in flight.
		const timeout = known ? undefined : setTimeout(finishWaiting, 8_000);
		const delays = [1_000, 3_000, 10_000, 30_000];
		let attempt = 0;
		let retry: ReturnType<typeof setTimeout> | undefined;
		const visible = () => {
			if (document.visibilityState === "visible") restore();
		};
		function clearRetry() {
			clearTimeout(retry);
			window.removeEventListener("online", restore);
			window.removeEventListener("focus", restore);
			document.removeEventListener("visibilitychange", visible);
		}
		function stop() {
			cancelled = true;
			clearTimeout(timeout);
			clearRetry();
			if (cancelBootstrap.current === stop) cancelBootstrap.current = undefined;
		}
		async function restore() {
			// Only listen between attempts. An in-flight refresh owns cookie rotation.
			clearRetry();
			if (cancelled || useSessionStore.getState().status === "signed-out") return;
			try {
				const ok = Boolean(client.accessToken) || (await client.refreshSession({ throwOnUnavailable: true }));
				if (cancelled || ok !== Boolean(client.accessToken)) return;
				if (!ok && web) storage.set(WEB_SESSION_EXPIRY, "0");
				useSessionStore.setState({ status: ok ? "signed-in" : "signed-out", booting: false });
			} catch (error) {
				finishWaiting();
				if (cancelled || !(error instanceof NetworkError || (error instanceof ApiError && error.status >= 500))) return;
				// A desktop shell does not always deliver `online`, so the wait keeps going at the
				// longest interval instead of ending after the first minute without a session.
				const delay = delays[attempt++] ?? delays[delays.length - 1] ?? 30_000;
				retry = setTimeout(restore, delay);
				window.addEventListener("online", restore);
				window.addEventListener("focus", restore);
				document.addEventListener("visibilitychange", visible);
			} finally {
				clearTimeout(timeout);
			}
		}
		cancelBootstrap.current = stop;
		void restore();
		return stop;
	}, [cancelBootstrap, client, queryClient, refreshTokenStorage, restoreUnmarkedWebSession, restoring, storage, web]);

	return null;
}

export function useData(): DataContextValue {
	const value = useContext(DataContext);
	if (!value) throw new Error("useData must be used inside <DataProvider>");
	return value;
}

export function useApi(): Endpoints {
	return useData().api;
}

/** The query cache, for the rare caller that needs to invalidate directly. */
export function useDataQueryClient() {
	return useQueryClient();
}
