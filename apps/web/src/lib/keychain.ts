/**
 * The shells' refresh-token storage.
 *
 * Desktop: the OS credential store, through refresh-token-only native commands. The webview never
 * writes the token anywhere a script could read after a reload; the native commands are the only
 * path, and the token is read once at start-up.
 *
 * iOS and Android: the token is kept in the webview's own storage, which lives inside the app's
 * sandbox. A native Keychain / Keystore plugin would replace this.
 *
 * Imported dynamically, and only when the page detects the Tauri runtime, so the browser build
 * never loads it (05-前端架构和技术栈 第十一节第 5 条).
 */
const SERVICE = "dev.yonder.desktop";
const ACCOUNT = "refresh-token";

export interface KeychainStorage {
	get(): string | null;
	set(value: string | null): void | Promise<void>;
	/** Resolves once the token has been read from the keychain; the session boot waits for it. */
	ready: Promise<void>;
}

/** True in local dev or internal test-autologin builds (never in production or unit tests). */
function isDevNoKeychainBuild(): boolean {
	return !import.meta.env.VITEST && (import.meta.env.DEV || import.meta.env.VITE_YONDER_DEV_AUTOLOGIN === "1");
}

export async function createKeychainStorage(): Promise<KeychainStorage> {
	if (import.meta.env.VITE_YONDER_ENVIRONMENT === "internal")
		return (await import("../internal/native.ts")).businessStorage();
	if (isDevNoKeychainBuild()) return sandboxStorage();
	if (isIosMobileShell()) return createIosSharedKeychainStorage();
	if (isMobileShell()) return sandboxStorage();
	const { invoke } = await import("@tauri-apps/api/core");
	let token: string | null = null;
	let pending = Promise.resolve();

	const ready = invoke<string | null>("get_desktop_refresh_token")
		.then((value) => {
			token = value;
		})
		.catch(() => {
			// A missing entry, or a denied keychain prompt, means "not signed in" rather than a crash.
			token = null;
		});

	return {
		ready,
		get: () => token,
		set(value) {
			token = value;
			// Preserve call order so a slow refresh write cannot overwrite a new sign-in or sign-out.
			// A failure means the user signs in again next launch, which is the safe direction to fail in.
			pending = pending
				.then(async () => {
					await invoke("set_desktop_refresh_token", { value });
				})
				.catch(() => undefined);
			return pending;
		},
	};
}

/** True when the page is running inside a Tauri webview. */
export function isTauri(): boolean {
	return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** True inside the iOS shell, where sibling preview builds can share one Keychain access group. */
function isIosMobileShell(): boolean {
	if (typeof navigator === "undefined") return false;
	return (
		/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
		(/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
	);
}

/**
 * Reads/writes the refresh token via the iOS shared Keychain plugin so multiple side-by-side
 * preview builds share a single login. Falls back to (and migrates from) localStorage seamlessly.
 */
async function createIosSharedKeychainStorage(): Promise<KeychainStorage> {
	const key = `${SERVICE}.${ACCOUNT}`;
	const { invoke } = await import("@tauri-apps/api/core");
	let token: string | null = null;
	let pending = Promise.resolve();

	const ready = Promise.resolve()
		.then(() => invoke<string | null>("plugin:yonder-ios-keychain|get_refresh_token"))
		.then((shared) => {
			if (shared) {
				token = shared;
				localStorage.setItem(key, shared);
				return;
			}
			const local = localStorage.getItem(key);
			if (local) {
				token = local;
				void Promise.resolve()
					.then(() => invoke("plugin:yonder-ios-keychain|set_refresh_token", { value: local }))
					.catch(() => undefined);
			}
		})
		.catch(() => {
			token = localStorage.getItem(key);
		});

	return {
		ready,
		get: () => token ?? localStorage.getItem(key),
		set(value) {
			token = value;
			if (value === null) localStorage.removeItem(key);
			else localStorage.setItem(key, value);
			pending = pending
				.then(async () => {
					await invoke("plugin:yonder-ios-keychain|set_refresh_token", { value });
				})
				.catch(() => undefined);
			return pending;
		},
	};
}

/** True inside the iOS or Android shell, where desktop credentials are not available. */
function isMobileShell(): boolean {
	if (typeof navigator === "undefined") return false;
	return (
		/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
		(/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
	);
}

function sandboxStorage(): KeychainStorage {
	const key = `${SERVICE}.${ACCOUNT}`;
	return {
		ready: Promise.resolve(),
		get: () => localStorage.getItem(key),
		set(value) {
			if (value === null) localStorage.removeItem(key);
			else localStorage.setItem(key, value);
		},
	};
}
