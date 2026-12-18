import { useSyncExternalStore } from "react";
import { isTauri } from "./keychain.ts";
import { isDesktopExperience } from "./platform.ts";

export function isForeground(): boolean {
	return document.visibilityState === "visible" && ((isTauri() && !isDesktopExperience()) || document.hasFocus());
}

export function subscribeForeground(change: () => void) {
	document.addEventListener("visibilitychange", change);
	window.addEventListener("focus", change);
	window.addEventListener("blur", change);
	window.addEventListener("yonder-foreground", change);
	return () => {
		document.removeEventListener("visibilitychange", change);
		window.removeEventListener("focus", change);
		window.removeEventListener("blur", change);
		window.removeEventListener("yonder-foreground", change);
	};
}

export function subscribeNativeWindowFocus(change: () => void) {
	if (!isTauri() || !isDesktopExperience()) return () => {};
	let active = true;
	const listening = import("@tauri-apps/api/window")
		.then(({ getCurrentWindow }) =>
			getCurrentWindow().listen("tauri://focus", () => {
				if (active) change();
			}),
		)
		.catch(() => undefined);
	return () => {
		active = false;
		void listening.then((unlisten) => unlisten?.()).catch(() => {});
	};
}

export function useForeground(): boolean {
	return useSyncExternalStore(subscribeForeground, isForeground, () => false);
}
