// Keep only the latest point until the next paint. Touch drags are handled
// by the scroll target, so a finger never pulls the eyes against the text.
export function observeGaze(svg: SVGSVGElement, wake: () => void) {
	const controller = new AbortController();
	const options = { passive: true, capture: true, signal: controller.signal };
	type Point = { x: number; y: number };
	let pending: Point | Element | undefined;
	let hold = 0;
	let strength = 1;
	let x = 0;
	let y = 0;
	let scrollTimer = 0;

	function look(target: Point | Element | undefined, seconds: number, weight = 1) {
		window.clearTimeout(scrollTimer);
		pending = target;
		hold = seconds;
		strength = weight;
		wake();
	}
	function pointer(event: PointerEvent) {
		const press = event.type === "pointerdown";
		if (event.isPrimary === false) return;
		if (!press && event.pointerType === "touch") return;
		look({ x: event.clientX, y: event.clientY }, press ? 1.45 : 0.95, press ? 1 : 0.86);
	}
	function focus(event: Event) {
		const target = event.target;
		if (
			target instanceof Element &&
			target.matches("input, textarea, [contenteditable=true], [role=textbox], :focus-visible")
		) {
			look(target, 1.6);
		}
	}
	function scroll(event: Event) {
		const area = event.target instanceof Element ? event.target : document.documentElement;
		window.clearTimeout(scrollTimer);
		scrollTimer = window.setTimeout(() => look(area, 0.95, 0.65), 150);
	}
	const reset = () => look(undefined, 0);
	window.addEventListener("pointermove", pointer, options);
	window.addEventListener("pointerdown", pointer, options);
	window.addEventListener("focusin", focus, options);
	window.addEventListener("input", focus, options);
	window.addEventListener("scroll", scroll, options);
	window.addEventListener("blur", reset, { signal: controller.signal });
	document.documentElement.addEventListener(
		"pointerleave",
		(event) => {
			if (event.pointerType === "mouse") reset();
		},
		{ signal: controller.signal },
	);

	return {
		sample(dt: number) {
			if (pending) {
				const face = svg.getBoundingClientRect();
				let target = pending;
				if (target instanceof Element) {
					const box = target.getBoundingClientRect();
					target = {
						x: (Math.max(0, box.left) + Math.min(window.innerWidth, box.right)) / 2,
						y: (Math.max(0, box.top) + Math.min(window.innerHeight, box.bottom)) / 2,
					};
				}
				// Compress each axis separately so a tap low on a tall phone still
				// has a clear left/right direction. Limit travel to an ellipse.
				const dx = Math.tanh((target.x - face.left - face.width / 2) / 120);
				const dy = Math.tanh((target.y - face.top - face.height / 2) / 160);
				const scale = strength / Math.max(1, Math.hypot(dx, dy));
				x = dx * scale;
				y = dy * scale;
				pending = undefined;
			}
			hold -= dt;
			return hold > 0 ? { x, y } : undefined;
		},
		dispose() {
			controller.abort();
			window.clearTimeout(scrollTimer);
		},
	};
}
