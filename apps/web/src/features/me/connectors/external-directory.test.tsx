// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { adapter, base, firstDevice, showDirectory, showOverview, state } from "./connectors-section.fixtures.tsx";
import { credentialValue } from "./external-directory.tsx";

beforeEach(() => {
	vi.stubEnv("VITE_YONDER_ENVIRONMENT", "production");
	state.external = [
		{ id: "amap", name: "Amap", connected: false, needsCredential: true },
		{ id: "hackernews", name: "Hacker News", connected: false, needsCredential: false },
	];
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

test("an empty directory from an older service has no external actions", () => {
	state.external = [];

	showDirectory();
	expect(screen.queryByRole("radio", { name: "External apps" })).toBeNull();
	expect(screen.queryByText("Hacker News")).toBeNull();
	expect(screen.queryByText("Xiaohongshu")).toBeNull();
});

test("a failed connection clears the password and never drafts or shows the upstream error", async () => {
	const ask = vi.fn();
	state.change.mockRejectedValueOnce({ code: "invalid_credential", message: "example-secret" });
	showDirectory(undefined, ask);
	fireEvent.click(screen.getByRole("radio", { name: "External apps" }));
	fireEvent.click(screen.getByText("Amap"));
	const panel = within(screen.getByRole("dialog"));
	const field = panel.getByLabelText(/Web service key/);
	expect(field).toHaveAttribute("type", "password");
	fireEvent.change(field, { target: { value: " example-secret " } });
	fireEvent.click(panel.getByRole("button", { name: "Verify and connect" }));
	expect(state.change).toHaveBeenCalledWith("amap", "connect", "example-secret");
	expect(await panel.findByRole("alert")).toHaveTextContent(/complete and valid/);
	expect(field).toHaveValue("");
	expect(document.body.innerHTML).not.toContain("example-secret");
	expect(ask).not.toHaveBeenCalled();
});

test("a configured key is not requested again and disconnect needs a second click", async () => {
	const amap = state.external[0];
	if (!amap) throw new Error("missing Amap fixture");
	amap.needsCredential = false;
	const rerender = showDirectory();
	fireEvent.click(screen.getByRole("radio", { name: "External apps" }));
	fireEvent.click(screen.getByText("Amap"));
	const panel = within(screen.getByRole("dialog"));
	expect(panel.queryByLabelText(/Web service key/)).toBeNull();
	fireEvent.click(panel.getByRole("button", { name: "Connect" }));
	await waitFor(() => expect(state.change).toHaveBeenCalledWith("amap", "connect", undefined));
	amap.connected = true;
	rerender(undefined);
	fireEvent.click(panel.getByRole("button", { name: "Disconnect" }));
	expect(state.change).toHaveBeenCalledTimes(1);
	fireEvent.click(panel.getByRole("button", { name: "Disconnect" }));
	await waitFor(() => expect(state.change).toHaveBeenCalledWith("amap", "disconnect", undefined));
});

test("the trial opens a question draft only for a connected service", () => {
	const ask = vi.fn();
	const news = state.external[1];
	if (!news) throw new Error("missing Hacker News fixture");
	news.connected = true;
	showDirectory(undefined, ask);
	expect(screen.queryByText("Hacker News")).toBeNull();
	fireEvent.click(screen.getByRole("radio", { name: "External apps" }));
	fireEvent.click(screen.getByText("Hacker News"));
	const panel = within(screen.getByRole("dialog"));
	fireEvent.click(panel.getByRole("button", { name: /Try/ }));
	expect(ask).toHaveBeenCalledWith(expect.stringContaining("Hacker News"));
	expect(state.change).not.toHaveBeenCalled();
});

test.each(["Douyin", "Xiaohongshu"])(
	"Mac approval drafts a plain-language %s request without exposing package metadata",
	(name) => {
		const ask = vi.fn();
		state.devices = [{ ...firstDevice, platform: "ios" }];
		showDirectory(undefined, ask);
		fireEvent.click(screen.getByRole("radio", { name: "External apps" }));
		fireEvent.click(screen.getByText(name));
		const panel = within(screen.getByRole("dialog"));
		expect(panel.getByText(/No background sync/)).toBeVisible();
		expect(panel.queryByRole("link")).toBeNull();
		fireEvent.click(panel.getByRole("button", { name: /Ask your assistant/ }));
		const text = ask.mock.calls[0]?.[0];
		expect(text).toContain(name.toLowerCase());
		expect(text).toContain("approval card");
		expect(text).not.toMatch(/manifest|entry_sha256|propose_custom|[{}]/);
		expect(text).not.toContain("/Users/");
		expect(state.change).not.toHaveBeenCalled();
	},
);

test("a Mac can open the source page directly before requesting approval", () => {
	state.devices = [{ ...firstDevice, platform: "macos" }];
	state.catalog = [{ id: "local-files", kind: "device", name: "Files", description: "", platforms: ["macos"] }];
	showDirectory();
	fireEvent.click(screen.getByRole("radio", { name: "External apps" }));
	fireEvent.click(screen.getByText("Douyin"));
	const panel = within(screen.getByRole("dialog"));
	expect(panel.getByText(/Keep the Mac/)).toBeVisible();
	expect(panel.getByRole("link")).toHaveAttribute(
		"href",
		"https://www.douyin.com/user/self?showSubTab=video&showTab=record",
	);
});

test("photos lead, followed by an external service and controls, and saved grants yield their spots", () => {
	state.devices = [{ ...firstDevice, platform: "macos" }];
	state.catalog = [
		{ id: "computer-control", name: "Control", description: "", kind: "device", platforms: ["macos"] },
		{ id: "apple-photos", name: "Photos", description: "", kind: "device", platforms: ["macos"] },
	];
	state.external.reverse();
	const files = { ...adapter(), supports: () => true };
	const rerender = showDirectory(files);
	const picks = () =>
		screen.getAllByRole("button", { name: /^Connect · / }).map((node) => node.getAttribute("aria-label"));
	expect(picks().slice(0, 4)).toEqual([
		"Connect · Apple Photos",
		"Connect · Hacker News",
		"Connect · Browser control",
		"Connect · Desktop control",
	]);
	state.instances = [{ ...base, connectorId: "apple-photos", accessMode: "limited" }];
	state.external = state.external.map((item) => ({ ...item, connected: item.id === "amap" }));
	rerender(files);
	expect(screen.queryByText("Apple Photos")).toBeNull();
	expect(screen.queryByText("Amap")).toBeNull();
	expect(picks().slice(0, 2)).toEqual(["Connect · Browser control", "Connect · Hacker News"]);
});

test("food services stay ahead of public listings in recommendations regardless of server order", () => {
	state.external.push(
		{ id: "mcdonalds", name: "McDonald’s", connected: false, needsCredential: true },
		{ id: "luckin", name: "Luckin Coffee", connected: false, needsCredential: true },
	);
	showDirectory();
	expect(screen.getByText("McDonald’s")).toBeVisible();
	expect(screen.getByText("Luckin Coffee")).toBeVisible();
	expect(screen.queryByText("Amap")).toBeNull();
	expect(screen.queryByText("Hacker News")).toBeNull();
});

test("an exhausted shortlist stays empty and keeps the system catalog one click away", () => {
	state.mail = true;
	state.accounts = [{ provider: "gmail", enabled: true, status: "connected" }];
	state.external = state.external.map((item) => ({ ...item, connected: true }));
	state.catalog = [{ id: "local-files", kind: "device", name: "Files", description: "", platforms: ["windows"] }];
	state.instances = [base];
	showDirectory(adapter());
	expect(screen.getByText("No new suggestions right now")).toBeVisible();
	expect(screen.queryByRole("button", { name: /Connected · / })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Browse system capabilities" }));
	expect(screen.getByRole("button", { name: "Connected · Computer files" })).toBeVisible();
});

test("recommendations omit existing services and the external tab preserves groups and a remote Mac connection", () => {
	state.mail = true;
	state.devices.push({ ...firstDevice, id: "mac", platform: "macos", name: "Work Mac", current: false });
	state.instances = [{ ...base, deviceId: "mac", connectorId: "custom:douyin", currentDevice: false, name: "Douyin" }];
	state.external.push(
		{ id: "mcdonalds", name: "McDonald’s", connected: false, needsCredential: true },
		{ id: "luckin", name: "Luckin Coffee", connected: true, needsCredential: true },
		{ id: "notion", name: "Notion", connected: false, needsCredential: true },
	);
	showDirectory();
	function section(name: string) {
		const region = screen.getByRole("heading", { name }).closest("section");
		if (!region) throw new Error("Missing group");
		return within(region).getAllByRole("button");
	}
	function checkGroups() {
		expect(section("Food & drinks")).toHaveLength(2);
		expect(section("Food & drinks")[0]).toHaveAccessibleName("Connected · Luckin Coffee");
		expect(section("Mac web pages")).toHaveLength(2);
		expect(section("News")).toHaveLength(1);
		expect(section("Developer services")).toHaveLength(2);
		expect(screen.getByRole("button", { name: "Connected · Douyin" })).toHaveTextContent("Safari");
		expect(screen.getAllByText("Douyin")).toHaveLength(1);
	}
	expect(screen.getByText("Gmail")).toBeVisible();
	expect(screen.queryByText("Amap")).toBeNull();
	expect(screen.queryByText("Notion")).toBeNull();
	expect(screen.getByText("McDonald’s")).toBeVisible();
	expect(screen.queryByText("Douyin")).toBeNull();
	expect(screen.queryByText("Luckin Coffee")).toBeNull();
	expect(screen.queryByText("Food & drinks")).toBeNull();
	fireEvent.click(screen.getByRole("radio", { name: "External apps" }));
	checkGroups();
	expect(screen.queryByRole("heading", { name: "External apps" })).toBeNull();
	expect(screen.queryByText("Gmail")).toBeNull();
	for (const [keyword, label] of [
		["Work Mac", "Douyin"],
		["reading", "Notion"],
		["coffee", "Luckin Coffee"],
		["map", "Amap"],
		["order", "McDonald’s"],
	] as const) {
		fireEvent.change(screen.getByRole("searchbox"), { target: { value: keyword } });
		expect(screen.getAllByText(label)).toHaveLength(1);
	}
});

test.each([
	["amap", "Amap", "https://console.amap.com/dev/key/app"],
	["mcdonalds", "McDonald’s", "https://open.mcd.cn/mcp/login"],
	["luckin", "Luckin Coffee", "https://open01.luckincoffeecdn.com/mcp#quickstart"],
	["notion", "Notion", "https://app.notion.com/developers/connections"],
] as const)("the %s guide links directly to setup and only reads the clipboard on click", async (id, label, href) => {
	state.external = [{ id, name: label, connected: false, needsCredential: true }];
	const readText = vi.fn().mockResolvedValue("example-secret");
	vi.stubGlobal("navigator", { ...navigator, clipboard: { readText }, userAgent: "iPhone" });
	const open = vi.spyOn(window, "open").mockReturnValue(null);
	showDirectory();
	fireEvent.click(screen.getByRole("radio", { name: "External apps" }));
	fireEvent.click(screen.getByText(label));
	const panel = within(screen.getByRole("dialog"));
	if (id === "mcdonalds" || id === "luckin") {
		expect(panel.queryByRole("list")).toBeNull();
		expect(panel.getByRole("link")).toHaveTextContent(/Get /);
	} else expect(panel.getAllByRole("listitem")).toHaveLength(3);
	const link = panel.getByRole("link");
	expect(link).toHaveAttribute("href", href);
	fireEvent.click(link);
	expect(open).toHaveBeenCalledWith(href, "_blank", "noopener,noreferrer");
	const button = panel.getByRole("button", { name: "Paste from clipboard" });
	const field = panel.getByPlaceholderText("Paste here");
	expect(button.closest("[data-input-frame]")).toContainElement(field);
	expect(readText).not.toHaveBeenCalled();
	fireEvent.click(button);
	await waitFor(() => expect(field).toHaveValue("example-secret"));
	expect(readText).toHaveBeenCalledOnce();
	expect(field).toHaveAttribute("type", "password");
	expect(state.change).not.toHaveBeenCalled();
});

test.each(["rejected", "empty"])("a %s paste preserves the field and focuses it for manual input", async (mode) => {
	const readText = vi.fn();
	if (mode === "empty") readText.mockResolvedValue("   ");
	else readText.mockRejectedValue(new Error("Denied"));
	vi.stubGlobal("navigator", { ...navigator, clipboard: { readText }, userAgent: "iPhone" });
	showDirectory();
	fireEvent.click(screen.getByRole("radio", { name: "External apps" }));
	fireEvent.click(screen.getByText("Amap"));
	const panel = within(screen.getByRole("dialog"));
	const field = panel.getByPlaceholderText("Paste here");
	fireEvent.change(field, { target: { value: "previous" } });
	fireEvent.click(panel.getByRole("button", { name: "Paste from clipboard" }));
	await waitFor(() => expect(field).toHaveFocus());
	expect(field).toHaveValue("previous");
	expect(state.change).not.toHaveBeenCalled();
});

const coffee = {
	url: "https://gwmcp.lkcoffee.com/order/user/mcp",
	headers: { Authorization: "Bearer sample-coffee-token" },
};
const burger = { url: "https://mcp.mcd.cn/", headers: { Authorization: "Bearer sample-burger-token" } };
test("only extract the selected provider token from official MCP JSON", () => {
	const complete = JSON.stringify({ mcpServers: { "my-coffee": coffee, burger } });
	expect(credentialValue("luckin", complete)).toBe("sample-coffee-token");
	expect(credentialValue("mcdonalds", complete)).toBe("sample-burger-token");
	expect(credentialValue("notion", complete)).toBe("");
	expect(credentialValue("luckin", "Bearer sample-coffee-token")).toBe("sample-coffee-token");
	for (const servers of [
		{ burger },
		{ coffee, duplicate: coffee },
		{ bad: { ...coffee, url: coffee.url + ".invalid" } },
		{ bad: { ...coffee, headers: { Authorization: "Bearer <replace>" } } },
	]) {
		expect(credentialValue("luckin", JSON.stringify({ mcpServers: servers }))).toBe("");
	}
});
test("sending a configuration only passes a single token and clears the field", async () => {
	state.external = [{ id: "luckin", name: "Luckin Coffee", connected: false, needsCredential: true }];
	showDirectory();
	fireEvent.click(screen.getByText("Luckin Coffee"));
	const panel = within(screen.getByRole("dialog"));
	const field = panel.getByPlaceholderText("Paste here");
	fireEvent.change(field, { target: { value: JSON.stringify({ mcpServers: { coffee, burger } }) } });
	fireEvent.click(panel.getByRole("button", { name: "Verify and connect" }));
	await waitFor(() => expect(state.change).toHaveBeenCalledWith("luckin", "connect", "sample-coffee-token"));
	expect(field).toHaveValue("");
});

test("overview follows the live catalog and opens the existing service panel without connecting", () => {
	state.external.push({ id: "mcdonalds", name: "McDonald’s", connected: false, needsCredential: true });
	const refresh = showOverview();
	expect(screen.queryByText("Notifications and usage")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /Everyday services.*2/ }));
	expect(screen.queryByText("Hacker News")).toBeNull();
	fireEvent.click(screen.getByText("Amap"));
	expect(screen.getByRole("dialog")).toBeVisible();
	expect(state.change).not.toHaveBeenCalled();
	state.external = [];
	refresh(undefined);
	expect(screen.queryByText("Everyday services")).toBeNull();
	expect(screen.getByRole("button", { name: "Add other apps" })).toBeVisible();
});
