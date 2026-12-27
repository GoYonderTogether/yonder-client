/** Read geometry only on entry, exit or drag takeover. Every frame uses the same
 * progress for the aperture, the shared portrait and the secondary content. */
export function panelReveal(panel: HTMLElement, source: Element) {
	const target = panel.querySelector<HTMLElement>("[data-reveal-target]");
	// On reversal, measure the resting slot rather than the last transformed frame.
	if (target) target.style.transform = "";
	const from = source.getBoundingClientRect();
	const to = target?.getBoundingClientRect();
	const bounds = panel.getBoundingClientRect();
	if (!from.width || !from.height || !to?.width || !to.height || !target) return null;
	const dx = from.left + from.width / 2 - to.left - to.width / 2;
	const dy = from.top + from.height / 2 - to.top - to.height / 2;
	const scale = from.width / to.width;
	// The tilted face and its tools can extend past the portrait slot. Keep
	// those pixels inside the aperture even at the very end of a return drag.
	const bleed = Math.min(from.width, from.height) * 0.16;
	const insets = [
		from.top - bounds.top - bleed,
		bounds.right - from.right - bleed,
		bounds.bottom - from.bottom - bleed,
		from.left - bounds.left - bleed,
	];
	const radius = Math.min(from.width, from.height) / 2;
	const layers = Array.from(panel.querySelectorAll<HTMLElement>("[data-reveal-layer]"), (node) => ({
		node,
		start: node.dataset.revealLayer === "detail" ? 0.54 : 0.32,
	}));
	return (exposed: number) => {
		const ratio = Math.max(0, Math.min(1, exposed));
		const open = 1 - ratio;
		target.style.transform = ratio
			? `translate3d(${dx * ratio}px, ${dy * ratio}px, 0) scale(${1 + (scale - 1) * ratio})`
			: "";
		panel.toggleAttribute("data-revealing", ratio > 0);
		panel.style.clipPath = ratio
			? `inset(${insets.map((n) => `${n * ratio}px`).join(" ")} round ${radius * ratio}px)`
			: "";
		for (const { node, start } of layers) {
			const t = Math.max(0, (open - start) / (1 - start));
			node.style.opacity = ratio ? String(t * t * (3 - 2 * t)) : "";
		}
	};
}
