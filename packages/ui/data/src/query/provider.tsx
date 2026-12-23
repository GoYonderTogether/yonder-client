/**
 * The one Provider the app mounts. It owns the API client, the query cache, its persistence, the
 * realtime connection and the sign-out sweep, so a feature calls `useMe()` and trusts the rest.
 */

import { useIsRestoring, useQueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import type { Endpoints } from "@yonder/api-client";
import { ApiClient, ApiError, createEndpoints, NetworkError } from "@yonder/api-client";
import type { MeResponse } from "@yonder/protocol";
import type { ReactNode, RefObject } from "react";
import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import { useSessionStore } from "../auth/session-store.ts";
import { createMemoryTokenStore } from "../auth/token-store.ts";
import { SESSION_LIFETIME_MS, WEB_SESSION_EXPIRY } from "../auth/web-session.ts";
import { endProductSession, startProductSession, watchProductConsent } from "../product-events.ts";
import { RealtimeConnection } from "../realtime/connection.ts";
import { clearChatCache } from "../storage/chat-cache.ts";
import type { Storage } from "../storage/index.ts";
import { createDefaultStorage } from "../storage/index.ts";
import {
	CACHE_MAX_AGE_MS,
	CACHE_STORAGE_KEY,
	CACHE_VERSION,
	createPersister,
	createQueryClient,
	dehydrateOptions,
} from "./client.ts";
import { keys } from "./keys.ts";

export interface DataProviderProps {
	/** Origin of the API: `""` on the web (same origin), the server address inside a shell. */
	baseUrl: string;
	appVersion: string;
	/** The main product window can check account consent after authenticating. */
	productEvents?: boolean;
	clientKind: "web" | "shell";
	/** A shell supplies keychain-backed storage for the refresh token. */
	refreshTokenStorage?: { get(): string | null; set(value: string | null): void | Promise<void> };
	/** Access-only session borrowed by an auxiliary shell window. */
	refreshAccessToken?: () => Promise<string | null>;
	/** Allow restoring a web refresh cookie before this local store has recorded a current session. */
	restoreUnmarkedWebSession?: boolean;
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
	/** Development only: drop the access token without touching the refresh credential. */
	expireAccessTokenForDev?: () => void;
	/** Drop every trace of the signed-in user: token, cache, stored preferences. */
	signOutLocal: () => Promise<void>;
	/** Replace the previous account's data with a newly authenticated session. */
	startSession: (session: { accessToken: string; refreshToken?: string; expiresIn?: number }) => Promise<void>;
}

const DataContext = createContext<DataContextValue | null>(null);

export function DataProvider({
	baseUrl,
	appVersion,
	productEvents = false,
	clientKind,
	refreshTokenStorage,
	refreshAccessToken,
	restoreUnmarkedWebSession = true,
	onSessionChange,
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
		});
		if (refreshTokenStorage) tokens.withRefreshStorage(refreshTokenStorage);
		const client = new ApiClient({
			baseUrl,
			tokens,
			clientKind,
			appVersion,
			...(refreshAccessToken ? { refreshAccessToken } : {}),
			onSessionLost: () => {
				endProductSession(client);
				cancelBootstrap.current?.();
				realtime.stop();
				void onSessionChange?.();
				void clearChatCache().catch(() => {});
				if (clientKind === "web") storage.set(WEB_SESSION_EXPIRY, "0");
				queryClient.removeQueries({ queryKey: keys.memory.all() });
				queryClient.removeQueries({ queryKey: keys.agentCards.all() });
				useSessionStore.setState({ status: "signed-out", booting: false });
			},
		});
		return import.meta.env.DEV
			? { client, realtime, expireAccessTokenForDev: () => tokens.setAccessToken(null) }
			: { client, realtime };
	}, [baseUrl, clientKind, appVersion, refreshTokenStorage, refreshAccessToken, onSessionChange, queryClient, storage]);
	const { client, realtime } = clientParts;
	useEffect(() => {
		if (productEvents) return watchProductConsent(client, realtime);
	}, [client, productEvents, realtime]);
	useEffect(() => {
		const stop = client.startSessionRenewal();
		const resume = () => client.renewSessionIfDue();
		window.addEventListener("online", resume);
		window.addEventListener("focus", resume);
		return () => {
			endProductSession(client);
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
			async startSession(session) {
				endProductSession(client);
				cancelBootstrap.current?.();
				await onSessionChange?.();
				await clearChatCache();
				realtime.stop();
				queryClient.clear();
				await persister.removeClient();
				storage.remove(CACHE_STORAGE_KEY);
				await client.setSession(session);
				if (productEvents) startProductSession(client, clientKind === "shell", true);
				useSessionStore.setState({ status: "signed-in", booting: false });
			},
			signOutLocal() {
				endProductSession(client);
				cancelBootstrap.current?.();
				// An explicit sign-out and the realtime revocation can arrive together.
				pendingSignOut.current ??= Promise.resolve()
					.then(async () => {
						await onSessionChange?.();
						await clearChatCache();
						await client.clearTokens();
						if (clientKind === "web") storage.set(WEB_SESSION_EXPIRY, "0");
						realtime.stop();
						queryClient.clear();
						await persister.removeClient();
						// Theme and language are device preferences and stay on the sign-in screen.
						storage.remove(CACHE_STORAGE_KEY);
						useSessionStore.setState({ status: "signed-out", booting: false });
					})
					.finally(() => {
						pendingSignOut.current = undefined;
					});
				return pendingSignOut.current;
			},
		}),
		[clientParts, client, clientKind, productEvents, api, realtime, storage, queryClient, persister, onSessionChange],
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
					productEvents={productEvents}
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
	productEvents,
	refreshTokenStorage,
	restoreUnmarkedWebSession,
}: {
	cancelBootstrap: RefObject<(() => void) | undefined>;
	web: boolean;
	productEvents: boolean;
	refreshTokenStorage: DataProviderProps["refreshTokenStorage"];
	restoreUnmarkedWebSession: boolean;
}) {
	const { client, storage } = useData();
	const queryClient = useQueryClient();
	const restoring = useIsRestoring();
	useEffect(() => {
		if (restoring) return;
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
		const known = web ? Number(expires) > Date.now() : Boolean(refreshTokenStorage?.get());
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
				if (ok && productEvents) startProductSession(client, !web, false);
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
	}, [
		cancelBootstrap,
		client,
		productEvents,
		queryClient,
		refreshTokenStorage,
		restoreUnmarkedWebSession,
		restoring,
		storage,
		web,
	]);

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
