/**
 * The one place that knows how to talk to the server. Every call goes through `request`, so
 * credentials, headers, the error shape and the single retry-after-refresh live here once.
 *
 * Token storage is injected, because it differs per platform: an httpOnly cookie on the web, the
 * OS keychain in a shell. The client never touches `localStorage` for a token (10-质量 第四节).
 */
import type { ApiErrorBody, ErrorCode, RefreshResponse } from "@yonder/protocol";

export interface TokenStore {
	/** The access token, kept in memory by the caller. */
	getAccessToken(): string | null;
	setAccessToken(token: string | null): void;
	/** Shells keep the refresh token themselves; the web returns null and relies on the cookie. */
	getRefreshToken?(): string | null;
	setRefreshToken?(token: string | null): void | Promise<void>;
}

export type ApiResponse = Pick<Response, "status" | "ok" | "json" | "blob"> & {
	headers?: Pick<Headers, "get">;
	body?: { cancel?: () => void | Promise<void> } | null;
};

/** The host owns byte transfer only. The authenticated client still authorizes and commits the upload. */
export interface BackgroundTasks {
	/** Undefined means the host declined before sending anything. */
	relay(request: {
		url: string;
		headers: Record<string, string>;
		body: FormData | Blob;
		signal: AbortSignal;
	}): Promise<Response | undefined>;
	upload(request: {
		file: File;
		partSize: number;
		parts: readonly { number: number; url: string }[];
		signal: AbortSignal;
	}): Promise<"ok" | "unsupported" | "expired" | "cancelled" | "failed">;
}

export interface ApiClientOptions {
	backgroundTasks?: BackgroundTasks;
	/** Private preview builds require a fresh, server-confirmed test account on every login or rotation. */
	preview?: {
		request: (
			action: "create" | "list" | "login" | "refresh",
			body: unknown,
		) => Promise<{ status: number; body: unknown }>;
	};
	baseUrl: string;
	tokens: TokenStore;
	/** `web` uses cookies; `shell` sends `X-Yonder-Client: shell` and keeps the refresh token itself. */
	clientKind: "web" | "shell" | "miniprogram";
	appVersion: string;
	/** Called when a 401 cannot be recovered: the app returns to the sign-in screen. */
	onSessionLost?: () => void;
	/** A secondary shell window borrows an access token from the main window. */
	refreshAccessToken?: () => Promise<string | null>;
	/** Injectable for tests. */
	fetch?: (url: string, init: RequestInit) => Promise<ApiResponse>;
	/** Native hosts can supply an id without browser crypto. */
	requestId?: () => string;
	now?: () => number;
}

export class ApiError extends Error {
	readonly code: ErrorCode;
	readonly status: number;
	readonly messageKey: string;
	readonly details: Record<string, unknown> | undefined;
	readonly requestId: string | undefined;

	constructor(options: {
		code: ErrorCode;
		status: number;
		message: string;
		messageKey?: string;
		details?: Record<string, unknown>;
		requestId?: string;
	}) {
		super(options.message);
		this.name = "ApiError";
		this.code = options.code;
		this.status = options.status;
		this.messageKey = options.messageKey ?? `errors.${options.code}`;
		this.details = options.details;
		this.requestId = options.requestId;
	}
}

// The older meeting_storage_limit means the photo count in one recording.
// A generic 413 can also mean a single file is too large.
export function isStorageLimitError(error: unknown): boolean {
	return (
		error instanceof ApiError &&
		error.status === 413 &&
		(error.details?.reason === "storage_limit" || error.details?.reason === "attachment_storage_limit")
	);
}

/** A request that never reached the server. Distinguished so the interface can say "check your connection". */
export class NetworkError extends Error {
	constructor(cause: unknown) {
		super("the server could not be reached");
		this.name = "NetworkError";
		this.cause = cause;
	}
}

export interface RequestOptions {
	method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
	body?: unknown;
	/** Raw bodies skip JSON encoding. Only explicitly opted-in uploads may be offered to the host. */
	raw?:
		| { bytes: BodyInit; contentType?: string; background?: false }
		| { bytes: FormData | Blob; contentType?: string; background: true };
	responseType?: "blob" | "response";
	range?: string;
	signal?: AbortSignal;
	idempotencyKey?: string;
	/** Send the access token; default true for everything but the auth endpoints. */
	authenticated?: boolean;
	/** An `If-None-Match` validator, for a catalog the server versions with an ETag. */
	ifNoneMatch?: string;
	/** Let a 304 resolve to `undefined` rather than throw: the cached copy is still current. */
	allowNotModified?: boolean;
	/** One newly submitted message, only while the native sender is active. Never persist in the outbox. */
	foregroundLocation?: true;
	/** Internal: prevents a refresh loop. */
	retried?: boolean;
}

function permittedPreviewSession(value: unknown, login = false): boolean {
	const data = value as { previewAllowed?: unknown; accessToken?: unknown; isNewAccount?: unknown } | null;
	return (
		data?.previewAllowed === true &&
		typeof data.accessToken === "string" &&
		data.accessToken.length > 0 &&
		(login ? typeof data.isNewAccount === "boolean" : data.isNewAccount !== true)
	);
}

const previewDenied = () => new ApiError({ code: "forbidden", status: 403, message: "Preview account required" });

export class ApiClient {
	readonly #options: ApiClientOptions;
	#refreshing: Promise<boolean> | null = null;
	#generation = 0;
	#backgroundSession: AbortController | undefined;
	#expiresAt = Infinity;
	#renewAt = Infinity;
	#renewing = false;
	#renewTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(options: ApiClientOptions) {
		this.#options = options;
	}

	get supportsBackgroundUploads(): boolean {
		return !!this.#options.backgroundTasks && typeof globalThis.AbortSignal?.any === "function";
	}

	get requiresPreviewApproval(): boolean {
		return Boolean(this.#options.preview);
	}

	get baseUrl(): string {
		return this.#options.baseUrl;
	}

	async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
		const generation = this.#generation;
		const response = await this.#send(path, options);
		this.#assertSession(generation);
		if (response.status === 401 && options.authenticated !== false && !options.retried) {
			const refreshed = await this.#refreshOnce();
			this.#assertSession(generation);
			if (refreshed) return this.request<T>(path, { ...options, retried: true });
			this.#sessionLost();
			throw await toApiError(response);
		}
		if (!response.ok) {
			if (options.allowNotModified && response.status === 304) return undefined as T;
			throw await toApiError(response);
		}
		if (options.range && response.status !== 206) {
			try {
				await response.body?.cancel?.();
			} catch {}
			throw new ApiError({
				code: "upstream_unavailable",
				status: 502,
				message: "the server did not return a partial attachment",
			});
		}
		if (
			this.#options.preview &&
			["/v1/auth/preview/login", "/v1/auth/preview/create", "/v1/auth/refresh"].includes(path)
		) {
			const data: unknown = await response.json().catch(() => null);
			this.#assertSession(generation);
			if (
				!permittedPreviewSession(data, path !== "/v1/auth/refresh") ||
				(path === "/v1/auth/preview/login" && (data as { isNewAccount?: unknown }).isNewAccount !== false)
			)
				throw previewDenied();
			return data as T;
		}
		if (response.status === 204) return undefined as T;
		if (options.responseType === "response") return response as T;
		return (options.responseType === "blob" ? await response.blob() : await response.json()) as T;
	}

	async #send(path: string, options: RequestOptions): Promise<ApiResponse> {
		const headers: Record<string, string> = {};
		headers.accept = "application/json";
		headers["x-request-id"] = this.#options.requestId?.() ?? crypto.randomUUID();
		headers["x-client-version"] = this.#options.appVersion;
		headers["x-client-platform"] = this.#options.clientKind === "shell" ? "desktop" : this.#options.clientKind;
		if (options.idempotencyKey) headers["idempotency-key"] = options.idempotencyKey;
		if (options.foregroundLocation === true && this.#options.clientKind === "shell") headers["x-yonder-location"] = "1";
		if (options.ifNoneMatch) headers["if-none-match"] = options.ifNoneMatch;
		if (options.range) headers.range = options.range;
		if (this.#options.clientKind !== "web") headers["x-yonder-client"] = this.#options.clientKind;

		const preview = this.#options.preview;
		if (preview) {
			if (path.startsWith("/v1/auth/") && path !== "/v1/auth/sign-out") {
				const action =
					path === "/v1/auth/preview/create"
						? "create"
						: path === "/v1/auth/preview/list"
							? "list"
							: path === "/v1/auth/preview/login"
								? "login"
								: path === "/v1/auth/refresh"
									? "refresh"
									: null;
				if (!action || this.#options.clientKind !== "shell") throw previewDenied();
				try {
					const { status, body } = await preview.request(action, options.body);
					return new Response(JSON.stringify(body), { status });
				} catch (error) {
					throw new NetworkError(error);
				}
			}
		}
		if (options.authenticated !== false) {
			const token = this.accessToken;
			if (token) headers.authorization = `Bearer ${token}`;
		}

		let body: BodyInit | null = null;
		if (options.raw) {
			if (options.raw.contentType) headers["content-type"] = options.raw.contentType;
			body = options.raw.bytes;
		} else if (options.body !== undefined) {
			headers["content-type"] = "application/json";
			body = JSON.stringify(options.body);
		}

		try {
			const url = `${this.#options.baseUrl}${path}`;
			const method = options.method ?? (body ? "POST" : "GET");
			let signal = options.signal;
			if (
				options.raw?.background &&
				method === "POST" &&
				headers.authorization &&
				this.#options.backgroundTasks &&
				this.supportsBackgroundUploads
			) {
				signal = this.#backgroundSignal(signal);
				const response = await this.#options.backgroundTasks.relay({ url, headers, body: options.raw.bytes, signal });
				signal.throwIfAborted();
				if (response) return response;
			}
			return await (this.#options.fetch ?? fetch)(url, {
				method,
				headers,
				body,
				// The refresh cookie must travel, and only the refresh cookie needs to.
				credentials: preview ? "omit" : "include",
				...(preview ? { redirect: "error" as const } : {}),
				...(signal ? { signal } : {}),
			});
		} catch (error) {
			if ((error as { name?: string }).name === "AbortError") throw error;
			throw new NetworkError(error);
		}
	}

	/**
	 * One refresh at a time: several requests failing together must not rotate the token twice,
	 * which would look like reuse and revoke the session.
	 */
	#refreshOnce(): Promise<boolean> {
		if (this.#refreshing) return this.#refreshing;
		const generation = this.#generation;
		const locks = this.#options.clientKind === "web" ? globalThis.navigator?.locks : undefined;
		// Web tabs share the cookie. Hold the lock until its replacement has been received.
		const refresh = () => (generation === this.#generation ? this.#refresh() : Promise.resolve(false));
		const refreshing = (locks ? locks.request("yonder-auth-refresh", refresh) : refresh()).finally(() => {
			if (this.#refreshing === refreshing) this.#refreshing = null;
		});
		this.#refreshing = refreshing;
		return refreshing;
	}

	async #refresh(): Promise<boolean> {
		const generation = this.#generation;
		if (this.#options.refreshAccessToken) {
			// A bare token from another window carries no preview approval.
			if (this.#options.preview) return false;
			try {
				const token = await this.#options.refreshAccessToken();
				if (generation !== this.#generation) return false;
				this.#setAccessToken(token);
				return token !== null;
			} catch {
				return false;
			}
		}
		const refreshToken = this.#options.tokens.getRefreshToken?.() ?? null;
		if (this.#options.clientKind !== "web" && !refreshToken) return false;
		// A stalled fetch otherwise owns every future refresh, including the cross-tab cookie lock.
		const controller = typeof AbortController === "undefined" ? undefined : new AbortController();
		const timeout = controller && setTimeout(() => controller.abort(), 30_000);
		try {
			return await this.#rotate(refreshToken, generation, controller?.signal);
		} catch (error) {
			if (controller?.signal.aborted) throw new NetworkError(error);
			throw error;
		} finally {
			clearTimeout(timeout);
		}
	}

	async #rotate(refreshToken: string | null, generation: number, signal?: AbortSignal): Promise<boolean> {
		const response = await this.#send("/v1/auth/refresh", {
			method: "POST",
			body: refreshToken ? { refreshToken } : {},
			authenticated: false,
			retried: true,
			...(signal ? { signal } : {}),
		});
		if (generation !== this.#generation) return false;
		if (!response.ok) {
			const error = await toApiError(response);
			if (generation !== this.#generation) return false;
			const accountUnavailable =
				error.status === 403 &&
				(error.code === "account_suspended" ||
					error.code === "account_deleted" ||
					error.code === "account_pending_deletion");
			if (error.status !== 401 && !accountUnavailable && !(this.#options.preview && error.status === 403)) throw error;
			this.#setAccessToken(null);
			await this.#options.tokens.setRefreshToken?.(null);
			return false;
		}
		const body = (await response.json().catch(() => null)) as Partial<RefreshResponse> | null;
		if (generation !== this.#generation) return false;
		if (this.#options.preview && !permittedPreviewSession(body)) {
			this.#setAccessToken(null);
			await this.#options.tokens.setRefreshToken?.(null);
			return false;
		}
		if (typeof body?.accessToken !== "string" || !body.accessToken) {
			throw new ApiError({
				code: "upstream_unavailable",
				status: 502,
				message: "the server did not return an access token",
			});
		}
		if (typeof body.refreshToken === "string" && body.refreshToken) {
			await this.#options.tokens.setRefreshToken?.(body.refreshToken);
		}
		if (generation !== this.#generation) return false;
		this.#setAccessToken(body.accessToken, body.expiresIn);
		return true;
	}

	#backgroundSignal(source?: AbortSignal) {
		this.#backgroundSession ??= new AbortController();
		const session = this.#backgroundSession;
		const signal = source ? AbortSignal.any([source, session.signal]) : session.signal;
		signal.throwIfAborted();
		return signal;
	}

	async uploadInBackground(request: Parameters<BackgroundTasks["upload"]>[0]) {
		if (!this.#options.backgroundTasks) return "unsupported";
		const signal = this.#backgroundSignal(request.signal);
		const result = await this.#options.backgroundTasks.upload({ ...request, signal });
		signal.throwIfAborted();
		return result;
	}

	/** Stop native work synchronously, before the asynchronous local sign-out sweep. */
	cancelBackgroundTasks() {
		if (!this.#options.backgroundTasks) return;
		this.#backgroundSession ??= new AbortController();
		this.#backgroundSession.abort();
	}

	#sessionLost() {
		this.cancelBackgroundTasks();
		this.#options.onSessionLost?.();
	}

	/** Guard a multi-request operation across sign-out or account switches, allowing token renewal. */
	captureSession(): () => void {
		const generation = this.#generation;
		return () => {
			this.#assertSession(generation);
			// Revocation precedes the asynchronous cache and token sweep.
			this.#backgroundSession?.signal.throwIfAborted();
		};
	}

	#assertSession(generation: number): void {
		if (generation !== this.#generation) throw Object.assign(new Error("session changed"), { name: "AbortError" });
	}

	/** Drop the in-memory token. The refresh cookie is cleared by the sign-out endpoint. */
	clearTokens(): void | Promise<void> {
		this.cancelBackgroundTasks();
		this.#generation += 1;
		this.#refreshing = null;
		this.#setAccessToken(null);
		return this.#options.tokens.setRefreshToken?.(null);
	}

	/** Save the newly authenticated session after the previous account's cache is cleared. */
	setSession(session: { accessToken: string; refreshToken?: string; expiresIn?: number }): void | Promise<void> {
		if (this.#options.preview && !permittedPreviewSession(session, true)) throw previewDenied();
		this.#backgroundSession?.abort();
		this.#backgroundSession = undefined;
		this.#generation += 1;
		this.#refreshing = null;
		this.#setAccessToken(session.accessToken, session.expiresIn);
		return this.#options.tokens.setRefreshToken?.(session.refreshToken ?? null);
	}

	/** The current access token, for the realtime handshake. Never logged. */
	get accessToken(): string | null {
		return Date.now() < this.#expiresAt ? this.#options.tokens.getAccessToken() : null;
	}

	#setAccessToken(token: string | null, expiresIn?: number) {
		const lifetime = typeof expiresIn === "number" && expiresIn > 0 ? expiresIn * 1000 : Infinity;
		this.#expiresAt = Date.now() + lifetime;
		this.#renewAt = this.#expiresAt - Math.min(120_000, lifetime / 2);
		this.#options.tokens.setAccessToken(token);
		this.#scheduleRenewal();
	}

	/** Only the application owns a renewal loop. One-shot cookie probes must not start one. */
	startSessionRenewal(): () => void {
		this.#renewing = true;
		this.#scheduleRenewal();
		return () => {
			this.#renewing = false;
			clearTimeout(this.#renewTimer);
		};
	}

	#scheduleRenewal(delay = this.#renewAt - Date.now()) {
		clearTimeout(this.#renewTimer);
		if (this.#renewing && Number.isFinite(delay))
			this.#renewTimer = setTimeout(() => this.renewSessionIfDue(), Math.max(0, delay));
	}

	/** A wake or network change may arrive before a suspended timer gets to run. */
	renewSessionIfDue(): void {
		if (!this.#renewing || Date.now() < this.#renewAt || !this.#options.tokens.getAccessToken()) return;
		const generation = this.#generation;
		void this.#refreshOnce().then(
			(ok) => {
				if (!ok && this.#renewing && generation === this.#generation) this.#sessionLost();
			},
			() => {
				if (generation === this.#generation) this.#scheduleRenewal(30_000);
			},
		);
	}

	/**
	 * Restore a session without waiting for an authenticated request to fail first.
	 * Startup can distinguish a temporary failure from an absent or conclusively rejected session.
	 */
	async refreshSession({ throwOnUnavailable = false }: { throwOnUnavailable?: boolean } = {}): Promise<boolean> {
		try {
			return await this.#refreshOnce();
		} catch (error) {
			if (throwOnUnavailable) throw error;
			return false;
		}
	}
}

async function toApiError(response: ApiResponse): Promise<ApiError> {
	let body: ApiErrorBody | null = null;
	try {
		body = (await response.json()) as ApiErrorBody;
	} catch {
		body = null;
	}
	const error = body?.error;
	return new ApiError({
		code: error?.code ?? (response.status === 401 ? "unauthenticated" : "internal"),
		status: response.status,
		message: error?.message ?? `HTTP ${response.status}`,
		...(error?.messageKey ? { messageKey: error.messageKey } : {}),
		...(error?.details ? { details: error.details } : {}),
		...(error?.requestId ? { requestId: error.requestId } : {}),
	});
}
