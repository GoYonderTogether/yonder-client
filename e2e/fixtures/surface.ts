import { expect, type Locator } from "@playwright/test";

const opaque = /^(?:rgb\(|color\(srgb )[^/]+\)$/;

export async function expectSolidSurface(surface: Locator) {
	await expect(surface).toHaveCSS("background-color", opaque);
	await expect(surface).toHaveCSS("background-image", "none");
	await expect(surface).toHaveCSS("backdrop-filter", "none");
	await expect(surface).toHaveCSS("opacity", "1");
}

export async function expectBotBubble(avatar: Locator) {
	await expect(avatar).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
	await expect(avatar).toHaveCSS("box-shadow", "none");
	await expect(avatar.locator("[data-bot-shell]")).toHaveCSS("fill", opaque);
}

export async function expectPrivacyCover(cover: Locator) {
	await expect(cover).toHaveCSS("opacity", "1");
	const { alpha, blur } = await cover.evaluate((node) => {
		const style = getComputedStyle(node);
		const pixel = document.createElement("canvas").getContext("2d");
		if (!pixel) throw new Error("Missing color probe");
		pixel.fillStyle = style.backgroundColor;
		pixel.fillRect(0, 0, 1, 1);
		return {
			alpha: pixel.getImageData(0, 0, 1, 1).data[3],
			blur: Number(/blur\(([\d.]+)px\)/.exec(style.backdropFilter)?.[1]),
		};
	});
	// A 99.5% tint rounds to 254 on an 8-bit surface. Some engines report 255.
	expect(alpha).toBeGreaterThanOrEqual(254);
	expect(blur).toBeGreaterThanOrEqual(30);
}

export async function expectHeaderFade(header: Locator, safeTop = 0) {
	const edge = await header.evaluate((node) => {
		const inset = getComputedStyle(node, "::before");
		const fade = getComputedStyle(node, "::after");
		const box = node.getBoundingClientRect();
		// Both layouts use the original fade, extending one spacing-4 below
		// the stable frame, regardless of the avatar's current size.
		const probe = document.createElement("div");
		probe.style.cssText = "position:absolute;width:var(--spacing-4)";
		node.append(probe);
		const extension = probe.getBoundingClientRect().width;
		probe.remove();
		return {
			background: inset.backgroundColor,
			height: Number.parseFloat(inset.height),
			width: Number.parseFloat(inset.width),
			headerWidth: box.width,
			fadeTop: Number.parseFloat(fade.top),
			fadeBottom: Number.parseFloat(fade.bottom),
			extension,
			duration: fade.transitionDuration,
			gradient: fade.backgroundImage,
			filters: [inset.backdropFilter, fade.backdropFilter],
			pointerEvents: [inset.pointerEvents, fade.pointerEvents],
		};
	});
	expect(edge.background).toMatch(opaque);
	expect(edge.height).toBeCloseTo(safeTop, 0);
	expect(edge.width).toBeCloseTo(edge.headerWidth, 0);
	expect(edge.fadeTop).toBeCloseTo(edge.height, 0);
	expect(edge.extension).toBeGreaterThan(0);
	expect(edge.fadeBottom).toBeCloseTo(-edge.extension, 0);
	expect(edge.duration).toBe("0s");
	expect(edge.gradient).toContain("50%");
	expect(edge.gradient).toMatch(/^linear-gradient\(.+(?:transparent|rgba\([^)]+, 0\))\)$/);
	expect(edge.filters).toEqual(["none", "none"]);
	expect(edge.pointerEvents).toEqual(["none", "none"]);
	return edge.height;
}
