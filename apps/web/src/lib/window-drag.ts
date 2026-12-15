import { isDesktopShell } from "./platform.ts";

/** Let Tauri handle the native drag and double-click, including mouseup on macOS. */
export function installWindowDrag(root: HTMLElement) {
	if (!isDesktopShell()) return;
	const attr = "data-tauri-drag-region";
	let restore: (() => void) | undefined;
	function prepare(event: MouseEvent) {
		restore?.();
		const target = event.target;
		if (event.button !== 0 || event.defaultPrevented || !(target instanceof Element)) return;
		const shell = target.closest("[data-window-layout]");
		if (
			!shell ||
			target.closest(
				'button,a,input,textarea,select,[contenteditable],[role="button"],[role="tab"],[role="menu"],[role="menuitem"],[role="separator"],[draggable="true"],[data-overlay-backdrop],[data-detail-backdrop]',
			)
		)
			return;
		// Measure the existing rail header so scaling the UI also scales the top strip.
		const header = shell.querySelector("nav > header[data-tauri-drag-region]");
		if (!header || event.clientY >= header.getBoundingClientRect().bottom) return;
		// Tauri walks from the hit up to this marker, stopping at buttons, links,
		// editable controls and tabs. No overlay or second startDragging call.
		const region = target.closest("[data-tauri-drag-region]") ?? shell;
		const previous = region.getAttribute(attr);
		if (previous === "false") return;
		region.setAttribute(attr, "deep");
		const frame = requestAnimationFrame(() => restore?.());
		restore = () => {
			cancelAnimationFrame(frame);
			if (previous === null) region.removeAttribute(attr);
			else region.setAttribute(attr, previous);
			restore = undefined;
		};
	}
	root.addEventListener("mousedown", prepare);
	root.addEventListener("mouseup", prepare);
}
