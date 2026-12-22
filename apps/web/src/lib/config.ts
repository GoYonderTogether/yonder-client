import { internalOrigin } from "../../../../scripts/release/internal-origin.mjs";

export const internalBuild = () => import.meta.env.VITE_YONDER_ENVIRONMENT === "internal";

/**
 * The version this bundle was built with. `vite.config.ts` replaces the identifier at build time,
 * so the About section and the server can be compared without asking the network.
 */
export const BUILD_VERSION: string = __YONDER_VERSION__;
export const NATIVE_BUILD_CHANNEL = import.meta.env.VITE_YONDER_BUILD_CHANNEL === "beta" ? "beta" : "stable";

/** The production API origin, used by a shell build that was not given one at build time. */
export const PRODUCTION_API_ORIGIN = "https://yonderbot.net";
export const LEGACY_API_ORIGIN = "https://yonder.zethai.cn";

/**
 * Where the API lives.
 *
 * - On the web the page and the API share an origin, so `""` is right: `/v1` and `/files` are
 *   same-origin requests (and the dev server proxies them).
 * - Inside a shell the page is loaded from `tauri://localhost`, so a relative URL would be resolved
 *   by the webview against a scheme that has no server. The shell therefore needs an absolute
 *   origin: `VITE_API_BASE` when the build was given one, otherwise the production origin.
 */
function isPrivateLanHost(hostname: string): boolean {
	if (hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".local")) return true;
	if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
	if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
	const match = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(hostname);
	if (match) {
		const second = Number(match[1]);
		if (second >= 16 && second <= 31) return true;
	}
	return false;
}

export function apiBaseUrl(options: { shell?: boolean; dev?: boolean; configuredBase?: string } = {}): string {
	if (internalBuild()) {
		const target = internalOrigin(import.meta.env.VITE_API_BASE);
		if (options.shell === false && typeof location !== "undefined" && !options.dev && location.origin !== target)
			throw new Error("Internal Web requires the isolated API origin");
		return target;
	}
	const configured = options.configuredBase ?? import.meta.env.VITE_API_BASE;
	const allowLanHttp =
		options.dev === true ||
		import.meta.env.VITE_YONDER_DEV_AUTOLOGIN === "1" ||
		(options.dev !== false && !import.meta.env.VITEST && import.meta.env.DEV);
	if (typeof configured === "string" && configured.trim() !== "") {
		const url = new URL(configured.trim());
		const httpAllowed =
			url.hostname === "localhost" || url.hostname === "127.0.0.1" || (allowLanHttp && isPrivateLanHost(url.hostname));
		if (url.protocol !== "https:" && !httpAllowed) {
			throw new Error("A custom Yonder server must use HTTPS, except on localhost.");
		}
		if (url.username || url.password || url.search || url.hash) {
			throw new Error("The server address must be an origin, without credentials, query or hash.");
		}
		return url.origin + url.pathname.replace(/\/$/, "");
	}
	// `tauri dev` loads the page from the Vite dev server, which proxies the API like on the web.
	// (On Windows a release build is also served over http://tauri.localhost, so check the build
	// mode, not the protocol.)
	if (options.shell && !options.dev) return PRODUCTION_API_ORIGIN;
	return "";
}
