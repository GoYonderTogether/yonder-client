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

export async function expectHeaderFade(header: Locator, mode: "expanded" | "reading" = "expanded") {
	const edge = await header.evaluate((node) => {
		const inset = getComputedStyle(node, "::before");
		const fade = getComputedStyle(node, "::after");
		const box = node.getBoundingClientRect();
		const identity = node.querySelector("[data-chat-agent-title][data-reading] [data-chat-agent-identity]");
		const row = identity?.getBoundingClientRect();
		return {
			background: inset.backgroundColor,
			height: Number.parseFloat(inset.height),
			width: Number.parseFloat(inset.width),
			headerWidth: box.width,
			fadeTop: Number.parseFloat(fade.top),
			fadeBottom: Number.parseFloat(fade.bottom),
			rowBottom: row ? box.bottom - row.bottom : null,
			gradient: fade.backgroundImage,
			filters: [inset.backdropFilter, fade.backdropFilter],
			pointerEvents: [inset.pointerEvents, fade.pointerEvents],
		};
	});
	expect(edge.background).toMatch(opaque);
	expect(edge.height).toBeGreaterThan(0);
	expect(edge.width).toBeCloseTo(edge.headerWidth, 0);
	expect(edge.fadeTop).toBeCloseTo(edge.height, 0);
	if (mode === "reading") {
		// The frame keeps its expanded height while its cover follows the compact row.
		expect(edge.fadeBottom).toBeGreaterThan(0);
		expect(edge.rowBottom).not.toBeNull();
		expect(edge.fadeBottom).toBeLessThan(edge.rowBottom ?? 0);
	} else {
		expect(edge.fadeBottom).toBeLessThan(0);
	}
	expect(edge.gradient).toMatch(/^linear-gradient\(.+(?:transparent|rgba\([^)]+, 0\))\)$/);
	expect(edge.filters).toEqual(["none", "none"]);
	expect(edge.pointerEvents).toEqual(["none", "none"]);
	return edge.height;
}
