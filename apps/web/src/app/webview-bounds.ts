export type BrowserBounds = { x: number; y: number; width: number; height: number };
const OBSTRUCTIONS =
	'[aria-modal="true"], [role="menu"], [data-pane-drag-shield], dialog[open]:not([role="presentation"])';

function visibleBounds(element: HTMLElement | null): BrowserBounds | null {
	if (!element || element.closest("[hidden], [inert]")) return null;
	for (const obstruction of document.querySelectorAll(OBSTRUCTIONS)) {
		if (
			!obstruction.contains(element) &&
			!obstruction.closest("[hidden], [inert]") &&
			obstruction.getClientRects().length
		)
			return null;
	}
	const rect = element.getBoundingClientRect();
	const dock = element.closest("[data-detail-dock]")?.getBoundingClientRect();
	const x = Math.ceil(Math.max(0, rect.left, dock?.left ?? 0));
	const y = Math.ceil(Math.max(0, rect.top, dock?.top ?? 0));
	const width = Math.floor(Math.min(window.innerWidth, rect.right, dock?.right ?? Infinity)) - x;
	const height = Math.floor(Math.min(window.innerHeight, rect.bottom, dock?.bottom ?? Infinity)) - y;
	return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** A native view covers HTML, so hide it whenever the host slot is covered or inactive. */
export function watchBrowserBounds(slot: () => HTMLElement | null, update: (bounds: BrowserBounds | null) => void) {
	let observed: HTMLElement | null = null;
	let frame = 0;
	let stopped = false;
	const resize = new ResizeObserver(schedule);
	const mutations = new MutationObserver(schedule);
	function schedule() {
		if (stopped || frame) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			const element = slot();
			if (observed !== element) {
				resize.disconnect();
				observed = element;
				if (element) resize.observe(element);
				const dock = element?.closest("[data-detail-dock]");
				if (dock) resize.observe(dock);
			}
			update(visibleBounds(element));
		});
	}
	mutations.observe(document.body, {
		subtree: true,
		childList: true,
		attributes: true,
		attributeFilter: ["aria-modal", "hidden", "inert", "open", "data-browser-clip"],
	});
	window.addEventListener("resize", schedule);
	window.addEventListener("scroll", schedule, true);
	schedule();
	return {
		schedule,
		stop() {
			stopped = true;
			cancelAnimationFrame(frame);
			window.removeEventListener("resize", schedule);
			window.removeEventListener("scroll", schedule, true);
			mutations.disconnect();
			resize.disconnect();
		},
	};
}
