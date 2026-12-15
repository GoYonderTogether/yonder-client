// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { installWindowDrag } from "./window-drag.ts";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

function fixture() {
	vi.useFakeTimers();
	const root = document.createElement("div");
	root.innerHTML = `<main data-window-layout="wide">
		<nav><header data-tauri-drag-region="true"></header></nav>
		<section><div></div></section>
		<header data-tauri-drag-region="true"><span>Title</span><button><svg><path /></svg></button></header>
		<input><div role="tab"><i></i></div><div role="separator"></div><button data-overlay-backdrop></button>
	</main>`;
	const rail = root.querySelector("nav header");
	if (!rail) throw new Error("Missing rail header");
	vi.spyOn(rail, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 84, 65));
	installWindowDrag(root);
	return (selector: string, y = 12, type = "mousedown", button = 0) => {
		const target = root.querySelector(selector);
		if (!target) throw new Error(`Missing target ${selector}`);
		target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientY: y, button, detail: 2 }));
		return root.querySelector('[data-tauri-drag-region="deep"]');
	};
}

test("the desktop strip follows the scaled rail and exposes gaps to Tauri only for the native event", () => {
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	const press = fixture();
	expect(press("section div", 64)?.tagName).toBe("MAIN");
	expect(press("section div", 65)).toBeNull();
	const title = press("header span", 20, "mouseup");
	expect(title?.tagName).toBe("HEADER");
	vi.advanceTimersByTime(30);
	expect(title?.getAttribute("data-tauri-drag-region")).toBe("true");
	expect(press("section", 12, "mousedown", 2)).toBeNull();
	for (const control of ["path", "input", "i", "[role=separator]", "[data-overlay-backdrop]"])
		expect(press(control)).toBeNull();
});

test("browser and mobile hosts do not extend the drag region", () => {
	expect(fixture()("section")).toBeNull();
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
	expect(fixture()("section")).toBeNull();
});
