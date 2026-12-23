import { isTauri } from "./keychain.ts";

export function isDesktopShell(): boolean {
	return isTauri() && typeof navigator !== "undefined" && !/iPhone|iPad|Android/i.test(navigator.userAgent);
}

export function supportsDesktopBrowser(): boolean {
	return isDesktopShell() && isDesktopExperience() && /Macintosh|Mac OS X|Windows/i.test(navigator.userAgent);
}

function isIosDevice(): boolean {
	const { userAgent, maxTouchPoints } = navigator;
	return /iPhone|iPad/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
}

export function isIosHomeScreenWebApp(): boolean {
	return (
		!isTauri() &&
		typeof navigator !== "undefined" &&
		"standalone" in navigator &&
		navigator.standalone === true &&
		isIosDevice()
	);
}

/** Width changes pane placement; the host decides whether desktop controls remain available. */
export function isDesktopExperience(): boolean {
	if (typeof navigator === "undefined") return false;
	return !isIosDevice() && !/Android/i.test(navigator.userAgent);
}

export function shouldShowScanner(): boolean {
	return typeof navigator !== "undefined" && !isDesktopExperience();
}

/**
 * The desktop app on macOS draws its traffic lights over the top-left corner of the window
 * (`titleBarStyle: Overlay`), so the frame keeps that corner empty. In a browser, or on Windows,
 * the corner is ours.
 */
export function isMacDesktopShell(): boolean {
	if (!isTauri() || typeof navigator === "undefined") return false;
	return /Macintosh|Mac OS X/i.test(navigator.userAgent) && !/iPhone|iPad/i.test(navigator.userAgent);
}

/**
 * Only the Windows desktop host can replace the native caption with app controls.
 */
export function isWindowsDesktopShell(): boolean {
	if (!isTauri() || typeof navigator === "undefined") return false;
	return /Windows/i.test(navigator.userAgent);
}

export type PlatformKind = "ios" | "android" | "desktop";
export type GlassVariant = "web" | "native-tabbar" | "native-regular" | "native-clear";

export function currentPlatform(): PlatformKind {
	if (typeof navigator === "undefined") return "desktop";
	if (isIosDevice()) return "ios";
	if (/Android/i.test(navigator.userAgent)) return "android";
	return "desktop";
}

function currentEngine(): "chromium" | "webkit" {
	if (typeof navigator === "undefined") return "webkit";
	const ua = navigator.userAgent;
	return /Chrome|Chromium|Edg|Android/i.test(ua) && !/CriOS/i.test(ua) ? "chromium" : "webkit";
}

export function currentGlassVariant(): GlassVariant {
	const raw = import.meta.env.VITE_YONDER_GLASS_VARIANT;
	if (raw === "native-tabbar" || raw === "native-regular" || raw === "native-clear" || raw === "web") return raw;
	return "web";
}

/** Sets `data-platform`, `data-engine`, `data-glass-variant`, native glass bridge, and safe-area geometry. */
export function initializeNativeMobile() {
	const root = document.documentElement;
	const platform = currentPlatform();
	const variant = currentGlassVariant();
	root.dataset.platform = platform;
	root.dataset.engine = currentEngine();
	root.dataset.glassVariant = variant;

	if (isTauri() && platform === "ios" && variant.startsWith("native-")) {
		const win = window as unknown as {
			__YONDER_NATIVE_GLASS_MODE__?: string;
			__YONDER_SYNC_NATIVE_TAB_BAR__?: (payload: unknown) => void;
		};
		win.__YONDER_NATIVE_GLASS_MODE__ = variant;
		win.__YONDER_SYNC_NATIVE_TAB_BAR__ = (payload: unknown) => {
			void import("@tauri-apps/api/core")
				.then(({ invoke }) => invoke("plugin:yonder-ios-glass|sync_tab_bar", { payload }))
				.catch(() => undefined);
		};
	}

	if (!isTauri() || isDesktopExperience()) return;
	root.dataset.nativeMobile = "true";
	// Native shells own the viewport. In a browser the user keeps the browser's zoom controls.
	const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
	if (viewport)
		viewport.content = "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover";
	const bridge = (window as unknown as { YonderInsets?: { getInsets(): string } }).YonderInsets;
	if (!bridge) return;
	try {
		const insets = JSON.parse(bridge.getInsets()) as Record<string, unknown>;
		for (const side of ["top", "right", "bottom", "left"]) {
			const value = insets[side];
			if (typeof value === "number" && Number.isFinite(value) && value >= 0)
				root.style.setProperty(`--native-safe-area-inset-${side}`, `${value}px`);
		}
	} catch {
		// The platform-provided CSS env() remains the fallback until native insets arrive.
	}
}
