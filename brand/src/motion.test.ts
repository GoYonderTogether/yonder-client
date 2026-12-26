import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import { botBubblePath, botFacePaths } from "../../packages/ui/chat-model/src/avatar.ts";
import { botSVG, MASTER_PATH, markSVG, REVERSE_PATH } from "./yonder-mark.js";

test("generated assets use the selected positive and reverse geometry", async () => {
	expect(REVERSE_PATH).not.toBe(MASTER_PATH);
	const asset = (name: string) => readFile(new URL(`../assets/${name}`, import.meta.url), "utf8");
	expect(await asset("svg/yonder-mark.svg")).toBe(markSVG());
	expect(await asset("svg/yonder-mark-black.svg")).toBe(markSVG({ color: "#111315" }));
	expect(await asset("svg/yonder-mark-white.svg")).toBe(markSVG({ color: "#ffffff", reverse: true }));
	expect(await asset("macos/menubar-template.svg")).toBe(markSVG({ color: "#000000" }));
});

test("the adaptive favicon shares the default Bot outline and eyes", async () => {
	const favicon = await readFile(new URL("../../apps/web/public/favicon.svg", import.meta.url), "utf8");
	expect(favicon).toBe(botSVG({ adaptive: true }));
	expect(favicon).toContain("prefers-color-scheme:dark");
	expect(favicon).toContain(botBubblePath);
	const eyes = botFacePaths(1);
	for (const detail of [eyes.left, eyes.right, eyes.transform]) expect(favicon).toContain(detail);
});

test("the mini program and app use the same desktop tile", async () => {
	const icon = (base: string) =>
		readFile(new URL(`../../${base}brand/assets/png/yonder-app-icon-1024.png`, import.meta.url));
	const tile = await icon("");
	for (const base of ["apps/", "apps/miniprogram/"]) expect((await icon(base)).equals(tile)).toBe(true);
});
