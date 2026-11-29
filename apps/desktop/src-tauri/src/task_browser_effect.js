// The page receives accessibly hidden visuals. Ownership remains in the native window.
(point, direction) => {
	const marker = "data-yonder-task-browser-effect";
	document.querySelector(`[${marker}]`)?.remove();
	const layer = document.createElement("div");
	layer.setAttribute(marker, "");
	layer.setAttribute("aria-hidden", "true");
	layer.style.setProperty("all", "initial", "important");
	layer.style.setProperty("position", "fixed", "important");
	layer.style.setProperty("inset", "0", "important");
	layer.style.setProperty("z-index", "2147483647", "important");
	layer.style.setProperty("pointer-events", "none", "important");
	const shadow = layer.attachShadow({ mode: "closed" });
	const halo = document.createElement("div");
	Object.assign(halo.style, {
		position: "absolute",
		pointerEvents: "none",
		boxSizing: "border-box",
		border: "2px solid #2684ff",
		boxShadow: "0 0 0 2px #fff, 0 2px 18px #2684ff59",
		backgroundColor: "#dbeafe35",
	});
	if (point) {
		const { top, left, right, bottom } = point;
		Object.assign(halo.style, {
			top: `${Math.max(4, top - 3)}px`,
			left: `${Math.max(4, left - 3)}px`,
			width: `${Math.max(0, Math.min(innerWidth - 4, right + 3) - Math.max(4, left - 3))}px`,
			height: `${Math.max(0, Math.min(innerHeight - 4, bottom + 3) - Math.max(4, top - 3))}px`,
			borderRadius: "8px",
		});
	} else {
		Object.assign(halo.style, {
			left: "calc(50% - 22px)",
			[direction < 0 ? "top" : "bottom"]: "14px",
			width: "44px",
			height: "6px",
			borderRadius: "8px",
		});
	}
	shadow.append(halo);
	document.documentElement.append(layer);
	setTimeout(() => layer.remove(), 950);
	if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
		halo.animate([{ opacity: 0.55 }, { opacity: 1, offset: 0.16 }, { opacity: 1, offset: 0.72 }, { opacity: 0 }], {
			duration: 950,
			easing: "ease-out",
			fill: "forwards",
		});
	}
};
