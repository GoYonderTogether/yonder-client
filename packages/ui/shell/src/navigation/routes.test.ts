import { describe, expect, test } from "vitest";
import { isTab, locate, MOBILE_TABS, ROUTES, TAB_SPECS, TABS, tabPath } from "./routes.ts";

describe("the tab registry", () => {
	test("desktop and phone expose the same destinations in the same order", () => {
		expect(MOBILE_TABS).toBe(TABS);
		expect(TABS.map(tabPath)).toEqual(["/ai", "/memory", "/tasks", "/people"]);
		expect(TAB_SPECS.ai).toMatchObject({ hasList: false, composer: true });
		expect(isTab("me")).toBe(false);
		expect(isTab("people")).toBe(true);
		expect(isTab("messages")).toBe(false);
		expect(isTab("contacts")).toBe(false);
	});
});

describe("the route table", () => {
	test("uses unique paths and the three layers", () => {
		expect(new Set(ROUTES.map((route) => route.path)).size).toBe(ROUTES.length);
		for (const route of ROUTES) expect(["tab", "detail", "overlay"]).toContain(route.layer);
	});

	test("segments stay in the tab layer and me is a detail", () => {
		for (const path of ["/tasks/scheduled"]) {
			expect(ROUTES.find((route) => route.path === path)?.layer).toBe("tab");
		}
		for (const path of ["/me", "/me/:section", "/me/:section/:page"]) {
			expect(ROUTES.find((route) => route.path === path)?.layer).toBe("detail");
		}
	});
});

describe("locate", () => {
	test("locates tab roots, segments and details", () => {
		expect(locate("/people")).toEqual({ tab: "people", detail: [] });
		expect(locate("/people/contacts")).toEqual({ tab: "people", detail: ["contacts"] });
		expect(locate("/ai")).toEqual({ tab: "ai", detail: [] });
		expect(locate("/ai/my%20bot")).toEqual({ tab: "ai", detail: ["my bot"] });
		expect(locate("/ai/visits/conv_1")).toEqual({ tab: "ai", detail: ["visits", "conv_1"] });
		expect(locate("/ideas")).toBeNull();
		expect(locate("/tasks/scheduled")).toEqual({ tab: "tasks", detail: [] });
		expect(locate("/tasks/scheduled/")).toEqual({ tab: "tasks", detail: [] });
		expect(locate("/tasks/scheduled/extra")).toEqual({ tab: "tasks", detail: [] });
		expect(locate("/tasks/item-1")).toEqual({ tab: "tasks", detail: ["item-1"] });
		expect(locate("/tasks/scheduled-1")).toEqual({ tab: "tasks", detail: ["scheduled-1"] });
		expect(locate("/memory/timeline")).toEqual({ tab: "memory", detail: ["timeline"] });
		expect(locate("/memory/g/sources%3A会议")).toEqual({ tab: "memory", detail: ["g", "sources:会议"] });
	});

	test("locates me separately from the tabs", () => {
		expect(locate("/me")).toEqual({ tab: null, detail: [] });
		expect(locate("/me/account/password")).toEqual({ tab: null, detail: ["account", "password"] });
	});

	test("does not locate retired or public routes", () => {
		expect(locate("/today")).toBeNull();
		expect(locate("/messages")).toBeNull();
		expect(locate("/contacts")).toBeNull();
		expect(locate("/sign-in")).toBeNull();
		expect(locate("/")).toBeNull();
	});
});
