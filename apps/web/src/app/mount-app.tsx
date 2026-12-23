import { AvatarImage } from "@yonder/ui-components";
import { setShellHaptics } from "@yonder/ui-shell";
import { ICON_STROKE } from "@yonder/ui-tokens";
import { LucideProvider } from "lucide-react";
import { type ContextType, StrictMode } from "react";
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

const CONTEXT_MENU_ALLOW =
	"input, textarea, [contenteditable]:not([contenteditable='false']), a[href], [data-selectable]";
const CONTEXT_MENU_CHROME =
	"button, summary, [role='button'], [role='menuitem'], [role='menuitemradio'], [role='option'], [role='tab'], [role='switch'], [role='checkbox'], [role='radio'], [role='listitem'], [role='row'], [role='listbox'], [role='tablist'], [role='menu'], li, [data-list-row], [data-list-group], [data-message-id], [data-card], .message-bubble, [data-interaction-card], header, nav, [data-mobile-dock], img, svg";

function hasSelectionAt(target: Element) {
	const selection = window.getSelection();
	if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
	return selection.containsNode(target, true);
}

function installContextMenuFallback() {
	document.addEventListener("contextmenu", (event) => {
		if (event.defaultPrevented || !(event.target instanceof Element)) return;
		if (hasSelectionAt(event.target) || event.target.closest(CONTEXT_MENU_ALLOW)) return;
		if (event.target.closest(CONTEXT_MENU_CHROME)) event.preventDefault();
	});
}

export function mountApp(root: HTMLElement, image: ContextType<typeof AvatarImage> = "img") {
	if (
		(import.meta.env.DEV || import.meta.env.VITE_YONDER_DEV_AUTOLOGIN === "1") &&
		typeof localStorage !== "undefined" &&
		!localStorage.getItem("yonder.locale")
	) {
		localStorage.setItem("yonder.locale", "zh-CN");
	}
	initializeNativeMobile();
	preventUnhandledDropNavigation();
	installContextMenuFallback();
	installWindowDrag(root);
	setShellHaptics(haptic);
	const tray = isTrayPanel();
	if (!tray) preloadPublicEntry(location.pathname);
	const app = createRoot(root);
	app.render(
		<StrictMode>
			<AvatarImage.Provider value={image}>
				<LucideProvider strokeWidth={ICON_STROKE.normal}>{tray ? <TrayPanel /> : <App />}</LucideProvider>
			</AvatarImage.Provider>
		</StrictMode>,
	);
	return () => app.unmount();
}
