import { setShellHaptics } from "@yonder/ui-shell";
import { ICON_STROKE } from "@yonder/ui-tokens";
import { LucideProvider } from "lucide-react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { preventUnhandledDropNavigation } from "../lib/document-navigation.ts";
import { haptic } from "../lib/haptics.ts";
import { initializeNativeMobile } from "../lib/platform.ts";
import { isTrayPanel } from "../lib/tray-bridge.ts";
import { installWindowDrag } from "../lib/window-drag.ts";
import { App } from "./app.tsx";
import { preloadPublicEntry } from "./router.tsx";
import { TrayPanel } from "./tray/panel.tsx";
import "../index.css";

export function mountApp(root: HTMLElement) {
	if (
		(import.meta.env.DEV || import.meta.env.VITE_YONDER_DEV_AUTOLOGIN === "1") &&
		typeof localStorage !== "undefined" &&
		!localStorage.getItem("yonder.locale")
	) {
		localStorage.setItem("yonder.locale", "zh-CN");
	}
	initializeNativeMobile();
	preventUnhandledDropNavigation();
	installWindowDrag(root);
	setShellHaptics(haptic);
	const tray = isTrayPanel();
	if (!tray) preloadPublicEntry(location.pathname);
	createRoot(root).render(
		<StrictMode>
			<LucideProvider strokeWidth={ICON_STROKE.normal}>{tray ? <TrayPanel /> : <App />}</LucideProvider>
		</StrictMode>,
	);
}
