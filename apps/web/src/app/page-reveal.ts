import type { TabId } from "@yonder/ui-shell";

const seen = new Set<TabId>();

/** Attach to the ready content, never the frame, scroll container or loading placeholder. */
export function revealPageOnce(tab: TabId, node: HTMLElement | null) {
	if (!node || seen.has(tab)) return;
	seen.add(tab);
	try {
		const key = `yonder.revealed.${tab}`;
		if (sessionStorage.getItem(key)) return;
		sessionStorage.setItem(key, "1");
	} catch {
		// Keep the in-memory guard when the host disallows session storage.
	}
	if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
	node.classList.add("motion-safe:animate-fade-in");
}
