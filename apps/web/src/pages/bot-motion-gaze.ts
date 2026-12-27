// A short look has a fixed end. Motion can change its destination briefly,
// but moving continuously never extends the look or its cooldown.
export function observeGaze(svg: SVGSVGElement, wake: (look: boolean) => void, canHover: () => boolean) {
	const controller = new AbortController();
	const options = { passive: true, capture: true, signal: controller.signal };
	type Point = { x: number; y: number };
	let pending: Point | Element | undefined;
	let touch: Point | undefined;
	let hold = 0;
	let strength = 1;
	let x = 0;
	let y = 0;
	let lastInput = performance.now();
	let nextLook = 0;
	let trackUntil = 0;
	const firstHover = lastInput + 2400;

	function restartQuietTime() {
		lastInput = performance.now();
	}
	function activity() {
		restartQuietTime();
		wake(false);
	}
	function look(target: Point | Element, hover = false) {
		activity();
		if (hover && lastInput < trackUntil && hold > 0) {
			pending = target;
			return;
		}
		if (lastInput < nextLook || (hover && (lastInput < firstHover || !canHover()))) return;
		nextLook = lastInput + 5200 + Math.random() * 5200;
		trackUntil = hover ? lastInput + 360 : 0;
		pending = target;
		hold = (hover ? 0.56 : 0.82) + Math.random() * 0.36;
		strength = hover ? 0.8 : 1;
		wake(true);
	}
	function pointer(event: PointerEvent) {
		if (event.isPrimary === false) return;
		const point = { x: event.clientX, y: event.clientY };
		if (event.pointerType === "touch") {
			// A touch isn't a tap until release. Never chase a swipe.
			if (event.type === "pointerdown") {
				touch = point;
				activity();
			} else if (touch) {
				const moved = Math.hypot(point.x - touch.x, point.y - touch.y) > 9;
				if (!moved && event.type === "pointerup") look(point);
				if (moved || event.type !== "pointermove") touch = undefined;
			}
			return;
		}
		if (event.type === "pointerdown") look(point);
		else if (event.type === "pointermove" && !event.buttons) look(point, true);
	}
	function focus(event: Event) {
		const target = event.target;
		if (
			target instanceof Element &&
			target.matches("input, textarea, [contenteditable=true], [role=textbox], :focus-visible")
		) {
			look(target);
		}
	}
	function reset() {
		touch = pending = undefined;
		hold = trackUntil = 0;
	}
	for (const type of ["pointermove", "pointerdown", "pointerup", "pointercancel"] as const)
		window.addEventListener(type, pointer, options);
	window.addEventListener("focusin", focus, options);
	window.addEventListener("input", focus, options);
	window.addEventListener("scroll", activity, options);
	window.addEventListener("keydown", activity, options);
	window.addEventListener("blur", reset, { signal: controller.signal });
	document.documentElement.addEventListener(
		"pointerleave",
		(event) => {
			if (event.pointerType === "mouse") reset();
		},
		{ signal: controller.signal },
	);

	return {
		restartQuietTime,
		quietFor() {
			return performance.now() - lastInput;
		},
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
		},
	};
}
