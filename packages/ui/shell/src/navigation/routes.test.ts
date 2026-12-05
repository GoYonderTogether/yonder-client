import { describe, expect, test } from "vitest";
import { isTab, locate, MOBILE_TABS, ROUTES, TAB_SPECS, TABS, tabPath } from "./routes.ts";

describe("the tab registry", () => {
	test("the phone dock has four tabs and desktop adds tasks", () => {
		expect(MOBILE_TABS).toEqual(["ai", "memory", "ideas", "people"]);
		expect(TABS.map(tabPath)).toEqual(["/ai", "/memory", "/ideas", "/tasks", "/people"]);
		expect(TAB_SPECS.ai).toMatchObject({ hasList: false, composer: true });
		expect(TAB_SPECS.people).toMatchObject({ hasList: true, composer: false });
		expect(isTab("me")).toBe(false);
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
		expect(locate("/ai")).toEqual({ tab: "ai", detail: [] });
		expect(locate("/ai/my%20bot")).toEqual({ tab: "ai", detail: ["my bot"] });
		expect(locate("/ai/visits/conv_1")).toEqual({ tab: "ai", detail: ["visits", "conv_1"] });
		expect(locate("/ideas")).toEqual({ tab: "ideas", detail: [] });
		expect(locate("/tasks/scheduled")).toEqual({ tab: "tasks", detail: ["scheduled"] });
		expect(locate("/memory/timeline")).toEqual({ tab: "memory", detail: ["timeline"] });
		expect(locate("/memory/g/sources%3A会议")).toEqual({ tab: "memory", detail: ["g", "sources:会议"] });
		expect(locate("/people")).toEqual({ tab: "people", detail: [] });
		expect(locate("/people/conv_1")).toEqual({ tab: "people", detail: ["conv_1"] });
		expect(locate("/people/contacts")).toEqual({ tab: "people", detail: ["contacts"] });
		expect(locate("/people/contacts/profile/alice")).toEqual({
			tab: "people",
			detail: ["contacts", "profile", "alice"],
		});
		expect(locate("/people/contacts/requests/request%3A1")).toEqual({
			tab: "people",
			detail: ["contacts", "requests", "request:1"],
		});
		expect(locate("/people/contacts/requests")).toEqual({ tab: "people", detail: ["contacts", "requests"] });
		expect(locate("/people/contacts/other/x")).toBeNull();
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
