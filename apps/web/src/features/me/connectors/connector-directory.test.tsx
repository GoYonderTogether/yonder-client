// @vitest-environment jsdom
import { focusManager } from "@tanstack/react-query";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { adapter, base, firstDevice, showDirectory, state } from "./connectors-section.fixtures.tsx";

function search(value: string) {
	fireEvent.change(screen.getByRole("searchbox"), { target: { value } });
}
const other = { ...firstDevice, id: "other", current: false, name: "Laptop", status: "offline" as const };
const custom = { ...base, id: "desk", connectorId: "custom:desk" as const, name: "Desk" };
const at = "2026-12-29T07:45:00Z";
const receipt = {
	manifest: { poll: { everySeconds: 60 }, events: { note: { recordFormat: "text" } } },
	pollAt: at,
	pollFailed: false,
	pollCount: 0,
	lastEventAt: at,
};

test.each([
	[{ pollFailed: true, historyPending: true }, "Last check failed"],
	[{ sourceSyncedAt: at, sourceFailedAt: at }, "Source sync incomplete"],
	[{ historyPending: true, pollCount: 100 }, "Older records are still pending"],
	[{ historyPending: false }, "No records received in this check"],
] as const)("a visible custom receipt shows %j and the most recent import separately", async (facts, summary) => {
	state.instances = [custom];
	state.details.mockResolvedValue({ ...receipt, ...facts });
	showDirectory();
	expect(state.details).not.toHaveBeenCalled();
	search("Desk");
	const tile = await screen.findByRole("button", { name: new RegExp(summary) });
	expect(tile).toHaveTextContent(summary);
	expect(tile).toHaveTextContent("Last imported");
	expect(state.details.mock.calls).toEqual([["desk"]]);
});

test("a visible custom receipt separates query-only tools, missing authorizations and a changed revision", async () => {
	state.instances = [custom];
	state.details.mockResolvedValueOnce(receipt).mockResolvedValueOnce({
		manifest: { events: {}, tools: [{ mode: "query" }] },
		lastEventAt: at,
	});
	const redraw = showDirectory();
	search("Desk");
	expect(await screen.findByText(/Last imported/)).toBeVisible();
	state.instances = [{ ...custom, revision: 2 }];
	redraw(undefined);
	expect(screen.queryByText(/Last imported/)).toBeNull();
	expect(await screen.findByText(/Query only/)).toHaveTextContent("No automatic imports");
	state.instances = [];
	redraw(undefined);
	expect(screen.queryByText(/Query only/)).toBeNull();
	expect(state.details.mock.calls).toEqual([["desk"], ["desk"]]);
});

test("a visible custom receipt cannot attribute mixed notifications to imported text", async () => {
	state.instances = [custom];
	state.details.mockResolvedValue({
		...receipt,
		manifest: { ...receipt.manifest, events: { ...receipt.manifest.events, notify: {} } },
	});
	showDirectory();
	search("Desk");
	expect(await screen.findByText(/Last event/)).toBeVisible();
	expect(screen.queryByText(/Last imported/)).toBeNull();
});

test.each([
	[["act"], "On demand. No automatic imports."],
	[["query", "act"], "On demand. No automatic imports."],
	[[], "No automatic check configured"],
] as const)("a non-polling custom entry with %j describes its actual tools", async (modes, expected) => {
	state.instances = [custom];
	state.details.mockResolvedValue({
		manifest: { events: { update: {} }, tools: modes.map((mode) => ({ mode })) },
	});
	showDirectory();
	search("Desk");
	expect(await screen.findByText(expected)).toBeVisible();
	expect(screen.queryByText(/Query only/)).toBeNull();
});

test.each([false, true])("a visible custom receipt on multiple devices, with a current computer %s", (current) => {
	state.devices = [
		{ ...firstDevice, current },
		{ ...other, status: "online" },
	];
	state.instances = [
		{ ...custom, id: "second", deviceId: other.id, currentDevice: false },
		{ ...custom, currentDevice: current },
	];
	showDirectory();
	search("Desk");
	expect(screen.getByText("Desk")).toBeVisible();
	expect(state.details.mock.calls).toEqual(current ? [["desk"]] : []);
});

test("a visible custom receipt cannot override a conflicting online status or a missing device snapshot", () => {
	state.devices = [{ ...firstDevice, status: "offline" }];
	state.instances = [custom];
	const redraw = showDirectory();
	search("Desk");
	expect(state.details).not.toHaveBeenCalled();
	state.devices = [firstDevice];
	state.snapshotUnavailable = true;
	redraw(undefined);
	expect(state.details).not.toHaveBeenCalled();
});

test.each([true, false])("a visible custom receipt on an offline computer, with a trusted time %s", async (known) => {
	state.devices = [{ ...firstDevice, status: "offline" }];
	state.instances = [{ ...custom, status: "offline" }];
	if (known) state.details.mockResolvedValue(receipt);
	else state.details.mockRejectedValue(new Error("unavailable"));
	showDirectory();
	search("Desk");
	expect(await screen.findByText(known ? /Last imported/ : /Last import unknown/)).toHaveTextContent("device offline");
	expect(screen.queryByText(/No records received/)).toBeNull();
});

test("a visible custom receipt refreshes pending history only while the directory is in front", async () => {
	vi.useFakeTimers();
	try {
		state.instances = [custom];
		state.details.mockResolvedValue({ ...receipt, historyPending: true });
		showDirectory();
		const advance = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
		search("Desk");
		await advance(10);
		expect(state.details).toHaveBeenCalledTimes(1);
		await advance(15_000);
		expect(state.details).toHaveBeenCalledTimes(2);
		focusManager.setFocused(false);
		await advance(60_000);
		expect(state.details).toHaveBeenCalledTimes(2);
		search("");
		focusManager.setFocused(true);
		await advance(60_000);
		expect(state.details).toHaveBeenCalledTimes(2);
	} finally {
		focusManager.setFocused(undefined);
		vi.useRealTimers();
	}
});

test("the four computer capabilities exist without a device and show a compatible setup path", () => {
	state.devices = [];
	const onAddDevice = vi.fn();
	showDirectory(undefined, undefined, undefined, undefined, onAddDevice);
	fireEvent.click(screen.getByRole("radio", { name: "System" }));

	for (const name of ["Computer files", "Terminal and development", "Browser control", "Desktop control"]) {
		expect(screen.getByRole("button", { name: `Connect · ${name}` })).toBeVisible();
	}
	fireEvent.click(screen.getByRole("button", { name: /Computer files$/ }));
	const dialog = within(screen.getByRole("dialog", { name: /Computer files$/ }));
	expect(dialog.getByText(/Windows/)).toBeVisible();
	fireEvent.click(dialog.getByRole("button", { name: /device/i }));
	expect(onAddDevice).toHaveBeenCalledWith(["windows"]);
	expect(state.create).not.toHaveBeenCalled();
});
test("the directory filters and searches device, cloud and custom entries without duplicates", () => {
	state.devices.push(other);
	state.mail = true;
	state.instances = [base, { ...base, id: "c", connectorId: "custom:desk", name: "Desk" }];
	showDirectory();
	const tabs = within(screen.getByRole("radiogroup", { name: "Connector categories" }));
	expect(tabs.getAllByRole("radio")).toHaveLength(4);
	expect(tabs.getByRole("radio", { name: "Recommended", checked: true })).toBeChecked();
	expect(screen.getByRole("button", { name: "Connect · Gmail" })).toHaveTextContent("Gmail");
	expect(screen.getByRole("button", { name: "Device app permissions" })).toBeVisible();

	expect(screen.queryByText("Desk")).toBeNull();
	expect(screen.queryByText("Computer files")).toBeNull();
	search("Desk");
	expect(screen.getAllByRole("button", { name: /Desk$/ })).toHaveLength(1);
	search("Computer files");
	expect(screen.getAllByRole("button", { name: /Computer files/ })).toHaveLength(1);
	expect(screen.queryByRole("region", { name: "General" })).toBeNull();
	fireEvent.change(screen.getByRole("searchbox"), { target: { value: "BROWSER" } });
	expect(screen.getByRole("button", { name: "Connect · Browser control" })).toBeVisible();
	expect(screen.queryByRole("button", { name: /Gmail/ })).toBeNull();
});
test("offline write-only access is flagged in both collapsed lists, unrelated capabilities stay quiet", () => {
	state.devices.push(other);
	state.instances = [
		{
			...base,
			connectorId: "computer-control",
			capabilities: { fileTools: true, terminal: false, desktop: false, browser: false },
			deviceId: "other",
			currentDevice: false,
			status: "offline",
		},
	];
	showDirectory(adapter());

	expect(screen.getByRole("button", { name: "Connect · Browser control" })).toBeVisible();
	expect(screen.queryByText("Computer files")).toBeNull();
	search("Computer files");
	const files = screen.getByRole("button", { name: /Computer files/ });
	expect(files).toHaveAccessibleName("Connect · Computer files");
	fireEvent.click(files);
	const dialog = within(screen.getByRole("dialog"));
	fireEvent.click(dialog.getByRole("button", { name: "Change device" }));
	const summary = dialog.getByText(/Offline devices/);
	expect(summary).toHaveTextContent("Choose permissions again on 1");
	expect(summary.closest("details")).not.toHaveAttribute("open");
	fireEvent.click(summary);
	fireEvent.click(dialog.getByRole("button", { name: /Laptop/ }));
	expect(dialog.getByRole("switch", { name: /Computer files/ })).toBeChecked();
	fireEvent.click(dialog.getByRole("button", { name: "Close" }));
	search("");
	fireEvent.click(screen.getByRole("button", { name: "Device app permissions" }));
	expect(screen.getByText(/Offline devices/)).toHaveTextContent("Choose permissions again on 1");
	expect(state.remove).not.toHaveBeenCalled();
});
test("a single eligible device skips the picker and exposes only the requested permission", () => {
	state.instances = [{ ...base, status: "offline" }];
	showDirectory(adapter());
	search("Computer files");

	fireEvent.click(screen.getByRole("button", { name: /Not ready.*Computer files/ }));
	const dialog = within(screen.getByRole("dialog"));
	expect(dialog.getByRole("switch", { name: /Computer files.*Read-only/ })).toBeChecked();
	expect(dialog.getAllByRole("switch")).toHaveLength(1);
	expect(dialog.getByText("Available on Windows")).toBeVisible();
	expect(state.create).not.toHaveBeenCalled();
});

test("selecting a device limits folder details to its own grants without enabling whole-device access", () => {
	state.devices.push({ ...other, status: "online" });
	state.instances = [
		{ ...base, scope: "folder", name: "First folder" },
		{ ...base, scope: "folder", id: "second", deviceId: other.id, currentDevice: false, name: "Second folder" },
	];
	showDirectory(adapter());
	search("Computer files");

	fireEvent.click(screen.getByRole("button", { name: /Computer files/ }));
	const dialog = within(screen.getByRole("dialog"));
	fireEvent.click(dialog.getByRole("button", { name: "Change device" }));
	fireEvent.click(dialog.getByRole("button", { name: /Laptop/ }));
	expect(dialog.getByText("Second folder")).toBeVisible();
	expect(dialog.queryByText("First folder")).toBeNull();
	expect(dialog.getByRole("switch", { name: /Computer files/ })).not.toBeChecked();
	expect(state.create).not.toHaveBeenCalled();
	expect(state.remove).not.toHaveBeenCalled();
});

test("device management folds offline devices in All and reveals the chosen offline device directly", () => {
	state.devices.push(other);
	showDirectory(adapter());

	fireEvent.click(screen.getByRole("button", { name: "Device app permissions" }));
	expect(screen.getByText(/Offline devices/).closest("details")).not.toHaveAttribute("open");
	fireEvent.click(screen.getByRole("button", { name: "Laptop" }));
	expect(screen.getByRole("region", { name: "Laptop" })).toBeVisible();
	expect(screen.queryByRole("region", { name: "Windows PC" })).toBeNull();
});

test.each(["snapshot", "error", "loading"])(
	"mail %s never offers an account sign-in or guesses an empty account list",
	(mode) => {
		state.mail = true;
		state.snapshotUnavailable = mode === "snapshot";
		state.mailError = mode === "error";
		state.mailLoading = mode === "loading";
		showDirectory();
		expect(screen.queryByText("Gmail")).toBeNull();
		fireEvent.click(screen.getByRole("radio", { name: "Mail" }));

		if (mode === "snapshot") {
			expect(screen.queryByText(/snapshot|status unknown/i)).toBeNull();
			expect(screen.getByRole("button", { name: /Gmail/ }).querySelector("svg.lucide")).toBeNull();
		}
		fireEvent.click(screen.getByRole("button", { name: /Gmail/ }));
		const dialog = within(screen.getByRole("dialog"));
		expect(dialog.queryByRole("textbox")).toBeNull();
		expect(dialog.queryByRole("button", { name: /sign in|connect|add account/i })).toBeNull();
		if (mode === "snapshot") {
			expect(dialog.getByText(/One-click sign-in/)).toBeVisible();
			expect(dialog.queryByText(/snapshot|status unknown|retry/i)).toBeNull();
		}
		if (mode === "error") {
			expect(dialog.getByText(/Unable to load mail accounts/)).toBeVisible();
			expect(dialog.getByRole("button", { name: /retry|try again/i })).toBeVisible();
		}
	},
);
test.each(["connected", "disabled", "needs_reauth"])(
	"a saved mail account with status %s stays among added accounts",
	(status) => {
		state.mail = true;
		state.accounts = [{ provider: "gmail", enabled: status !== "disabled", status }];
		showDirectory();
		expect(screen.queryByText("Gmail")).toBeNull();
		fireEvent.click(screen.getByRole("radio", { name: "Mail" }));

		const button = screen.getByRole("button", { name: /Gmail/ });
		expect(button.querySelector("[title]")).toHaveAttribute("title", button.getAttribute("aria-label"));
		expect(button.querySelectorAll("svg.lucide")).toHaveLength(1);
		expect(button).toHaveTextContent("Gmail");
		expect(button.querySelector("svg.lucide-check") !== null).toBe(status === "connected");
	},
);
test("a saved offline authorization is distinct from a ready one with an offline explanation", () => {
	state.devices = [other];
	state.instances = [{ ...base, deviceId: other.id, currentDevice: false, status: "offline" }];
	const rerender = showDirectory();
	search("Computer files");

	expect(screen.getByRole("button", { name: "Authorized, device offline · Computer files" })).toHaveTextContent(
		/Computer files/,
	);
	state.devices.push(firstDevice);
	state.instances.push(base);
	rerender(undefined);
	expect(screen.getByRole("button", { name: "Connected · Computer files" })).toHaveTextContent(/Computer files/);
});
test("a history-only snapshot shows saved file permissions without offline recovery actions", () => {
	state.snapshotUnavailable = true;
	state.devices = [other];
	state.instances = [{ ...base, deviceId: other.id, currentDevice: false, status: "offline" }];
	showDirectory(adapter());
	search("Computer files");

	const button = screen.getByRole("button", { name: "Computer files" });
	expect(button.querySelector("svg.lucide")).toBeNull();
	expect(screen.queryByText(/snapshot|status unknown/i)).toBeNull();
	fireEvent.click(button);
	const dialog = within(screen.getByRole("dialog"));
	expect(dialog.getByRole("switch", { name: /Computer files.*Read-only/ })).toBeChecked();
	expect(dialog.getByRole("switch", { name: /Computer files/ })).toBeDisabled();
	expect(dialog.queryByText(/offline|retry|snapshot|status unknown/i)).toBeNull();
	fireEvent.click(dialog.getByRole("button", { name: "Close" }));
	search("");
	fireEvent.click(screen.getByRole("button", { name: "Device app permissions" }));
	expect(screen.queryByText(/snapshot|status unknown/i)).toBeNull();
	expect(screen.queryByText(/offline|retry/i)).toBeNull();
	expect(screen.getByRole("switch", { name: /Computer files/ })).toBeDisabled();
});

test("a ready account wins over other paused or expired accounts and leaves a single quiet icon", () => {
	state.mail = true;
	state.accounts = ["disabled", "needs_reauth", "connected"].map((status) => ({
		provider: "gmail",
		status,
		enabled: status !== "disabled",
	}));
	showDirectory();
	fireEvent.click(screen.getByRole("radio", { name: "Mail" }));
	const tile = screen.getByRole("button", { name: "Connected · Gmail" });
	expect(tile).toHaveTextContent("Gmail");
	expect(tile.querySelector("svg.lucide-check")).not.toBeNull();
});
test("one read grant serves the directory while a write-only peer remains independently repairable", () => {
	state.devices.push({ ...other, status: "online" });
	state.instances = [
		base,
		{
			...base,
			id: "legacy",
			deviceId: other.id,
			currentDevice: false,
			connectorId: "computer-control",
			capabilities: { ...base.capabilities, fileTools: true },
		},
	];
	showDirectory(adapter());
	search("Computer files");

	fireEvent.click(screen.getByRole("button", { name: "Connected · Computer files" }));
	const panel = within(screen.getByRole("dialog"));
	expect(panel.getByRole("switch", { name: /Computer files.*Read-only/ })).toBeChecked();
	fireEvent.click(panel.getByRole("button", { name: "Change device" }));
	expect(panel.getByRole("button", { name: /Windows PC/ })).toHaveTextContent("Connected");
	const laptop = panel.getByRole("button", { name: /Laptop/ });
	expect(laptop).toHaveTextContent("Read access required");
	fireEvent.click(laptop);
	expect(panel.getByRole("switch", { name: /Computer files/ })).toBeChecked();
	expect(state.update).not.toHaveBeenCalled();
});
test("a limited photo grant works while the device picker retains its scope and shows a disconnected peer", () => {
	state.devices = [
		{ ...firstDevice, platform: "ios", name: "Phone" },
		{ ...other, platform: "ios", status: "online" },
	];
	state.catalog = [{ id: "apple-photos", name: "Photos", description: "", kind: "device", platforms: ["ios"] }];
	state.instances = [{ ...base, connectorId: "apple-photos", accessMode: "limited" }];
	showDirectory(adapter());
	search("Photos");

	fireEvent.click(screen.getByRole("button", { name: /Selected photos only · Apple Photos/ }));
	const panel = within(screen.getByRole("dialog"));
	fireEvent.click(panel.getByRole("button", { name: "Change device" }));
	const picker = within(screen.getByRole("dialog"));
	expect(picker.getByRole("button", { name: /Phone/ })).toHaveTextContent("Selected photos only");
	expect(picker.getByRole("button", { name: /Laptop/ })).toHaveTextContent("Not connected");
});

test("mail address search spans categories and clears on category selection", () => {
	state.mail = true;
	state.accounts = [{ provider: "gmail", status: "connected", enabled: true, email: "user@example.test" }];
	showDirectory();
	fireEvent.click(screen.getByRole("radio", { name: "System" }));
	expect(screen.queryByRole("button", { name: /Gmail/ })).toBeNull();
	fireEvent.change(screen.getByRole("searchbox"), { target: { value: "USER@EXAMPLE" } });
	expect(screen.getByRole("button", { name: "Connected · Gmail" })).toBeVisible();
	fireEvent.click(screen.getByRole("radio", { name: "Mail" }));
	expect(screen.getByRole("searchbox")).toHaveValue("");
});
test("setup recommendations only use this device and open its permission without a picker", () => {
	state.mail = true;
	state.devices.push({ ...other, status: "online" });
	state.instances = [{ ...base, deviceId: other.id, currentDevice: false }];
	showDirectory(adapter(), undefined, undefined, undefined, undefined, true);
	expect(screen.queryByRole("searchbox")).toBeNull();
	expect(screen.queryByRole("button", { name: /Gmail/ })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Connect · Computer files" }));
	const panel = within(screen.getByRole("dialog"));
	expect(panel.getByRole("switch", { name: /Computer files/ })).not.toBeChecked();
	expect(panel.queryByText("Laptop")).toBeNull();
	expect(state.create).not.toHaveBeenCalled();
});

test("Mac welcome recommends everyday apps first and leaves computer control last", () => {
	systemCatalog();
	state.devices = [{ ...firstDevice, platform: "macos" }];
	for (const id of [
		"apple-music",
		"apple-voice-memos",
		"apple-photos",
		"apple-contacts",
		"apple-reminders",
		"apple-notes",
	] as const)
		state.catalog.push({ id, name: id, description: "", kind: "device", platforms: ["macos"] });
	state.instances = [{ ...base, connectorId: "apple-reminders" }];
	showDirectory({ ...adapter(), supports: () => true }, undefined, undefined, undefined, undefined, true);
	expect(screen.queryByText("Recommended for this device")).toBeNull();
	const cards = screen.getAllByRole("button");
	expect(cards).toHaveLength(12);
	expect(cards[0]).toHaveAccessibleName("Connect · Computer files");
	expect(cards[1]).toHaveAccessibleName("Connect · Apple Notes");
	expect(cards[4]).toHaveAccessibleName("Connected · Apple Reminders");
	expect(cards[4]).toHaveTextContent("Connected");
	expect(cards[10]).toHaveAccessibleName("Connect · Terminal and development");
	expect(cards[11]).toHaveAccessibleName("Connect · Desktop control");
	expect(screen.getAllByRole("button", { name: /Apple Mail/ })).toHaveLength(1);
});

test("iPhone welcome retains limited photo access and excludes unsupported grants and remote apps", () => {
	state.devices = [
		{ ...firstDevice, platform: "ios" },
		{ ...other, platform: "macos" },
	];
	for (const id of [
		"apple-music",
		"apple-alarms",
		"apple-contacts",
		"apple-calendar",
		"apple-reminders",
		"apple-photos",
	] as const)
		state.catalog.push({ id, name: id, description: "", kind: "device", platforms: ["ios"] });
	state.catalog.push({ id: "apple-notes", kind: "device", name: "Notes", description: "", platforms: ["macos"] });
	state.instances = [
		{ ...base, connectorId: "apple-photos", accessMode: "limited" },
		{ ...base, id: "old", connectorId: "apple-alarms" },
	];
	showDirectory(
		{ ...adapter(), supports: (id) => id !== "apple-alarms" },
		undefined,
		undefined,
		undefined,
		undefined,
		true,
	);
	const cards = screen.getAllByRole("button");
	expect(cards).toHaveLength(5);
	expect(cards[0]).toHaveAccessibleName("Selected photos only · Apple Photos");
	expect(cards[0]).toHaveAccessibleDescription("Find photos by date");
	expect(cards[1]).toHaveAccessibleName("Connect · Apple Calendar");
	expect(cards[4]).toHaveAccessibleName("Connect · Apple Music");
	expect(screen.queryByText("Yonder alarms")).toBeNull();
	expect(screen.queryByText("Apple Notes")).toBeNull();
	fireEvent.click(screen.getByText("See what’s coming up"));
	expect(screen.getByRole("dialog", { name: "Apple Calendar" })).toBeVisible();
	expect(state.create).not.toHaveBeenCalled();
});

test("the iPhone welcome shows one alarm switch without upgrading an old read-only grant", () => {
	state.devices = [{ ...firstDevice, platform: "ios" }];
	state.catalog = (["apple-alarms", "apple-alarms-write"] as const).map((id) => ({
		id,
		name: id,
		description: "",
		kind: "device",
		platforms: ["ios"],
	}));
	state.instances = [{ ...base, connectorId: "apple-alarms" }];
	showDirectory({ ...adapter(), supports: () => true }, undefined, undefined, undefined, undefined, true);
	const alarms = screen.getByRole("button", { name: /Yonder alarms/ });
	expect(alarms).toHaveAccessibleDescription("Check and set Yonder alarms and timers");
	fireEvent.click(alarms);
	expect(screen.getByRole("switch")).toBeChecked();
	expect(state.create).not.toHaveBeenCalled();
});

test("recommendations leave saved connections and unavailable providers to their own categories", () => {
	state.mail = true;
	state.providerAvailable = false;
	state.devices = [{ ...firstDevice, current: false }];
	state.instances = [{ ...base, currentDevice: false }];
	showDirectory();
	expect(screen.queryByText("Computer files")).toBeNull();
	expect(screen.queryByText("Gmail")).toBeNull();
	expect(screen.queryByText("Browser control")).toBeNull();
	fireEvent.click(screen.getByRole("radio", { name: "Mail" }));
	expect(screen.getByRole("button", { name: /Gmail/ })).toBeVisible();
	fireEvent.click(screen.getByRole("radio", { name: "System" }));
	expect(screen.getByRole("button", { name: "Connected · Computer files" })).toBeVisible();
});

test("recommendations depend on a live configurable device and update after authorization", () => {
	const rerender = showDirectory();
	expect(screen.queryByText("Browser control")).toBeNull();
	rerender(adapter());
	expect(screen.getByText("Browser control")).toBeVisible();
	state.instances = [
		{ ...base, connectorId: "computer-control", capabilities: { ...base.capabilities, browser: true } },
	];
	rerender(adapter());
	expect(screen.queryByText("Browser control")).toBeNull();
	expect(screen.getByText("Desktop control")).toBeVisible();
	state.snapshotUnavailable = true;
	rerender(adapter());
	expect(screen.queryByText("Desktop control")).toBeNull();
	state.snapshotUnavailable = false;
	state.devices = [{ ...firstDevice, status: "offline" }];
	rerender(adapter());
	expect(screen.queryByText("Desktop control")).toBeNull();
});
function systemCatalog() {
	state.catalog = [
		{ id: "local-files", kind: "device", name: "Files", description: "", platforms: ["macos", "windows", "linux"] },
		{
			id: "computer-control",
			kind: "device",
			name: "Control",
			description: "",
			platforms: ["macos", "windows", "linux"],
		},
		{ id: "apple-calendar", kind: "device", name: "Calendar", description: "", platforms: ["macos", "ios"] },
		{ id: "apple-mail", kind: "device", name: "Mail", description: "", platforms: ["macos"] },
		{ id: "apple-mail-write", kind: "device", name: "Send", description: "", platforms: ["macos"] },
		{ id: "android-photos", kind: "device", name: "Photos", description: "", platforms: ["android"] },
	];
}
function system(name: RegExp) {
	const filters = screen.getByRole("group", { name: "Filter by system" });
	fireEvent.click(within(filters).getByRole("button", { name }));
	const section = screen.getByRole("heading", { name }).closest("section");
	if (!section) throw new Error("Missing system section");
	return within(section);
}
test("systems list all compatible platforms without an account device, and only link to supported installers", () => {
	state.devices = [];
	systemCatalog();
	const add = vi.fn();
	showDirectory(undefined, undefined, undefined, undefined, add);
	expect(screen.queryByRole("radio", { name: "Mail" })).toBeNull();
	fireEvent.click(screen.getByRole("radio", { name: "System" }));
	expect(system(/Android/).getByRole("button", { name: /Photos/ })).toBeVisible();
	const apple = system(/Apple devices/);
	expect(apple.getAllByRole("button", { name: /Apple Mail/ })).toHaveLength(1);
	expect(apple.getByRole("button", { name: /Apple Mail/ })).toHaveTextContent("macOS only");
	fireEvent.click(apple.getByRole("button", { name: /Apple Mail/ }));
	fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /device/i }));
	expect(add).toHaveBeenLastCalledWith(["macos"]);
	fireEvent.click(apple.getByRole("button", { name: /Calendar/ }));
	fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /device/i }));
	expect(add).toHaveBeenLastCalledWith(["macos", "ios"]);
	fireEvent.click(system(/Windows/).getByRole("button", { name: /Computer files/ }));
	fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /device/i }));
	expect(add).toHaveBeenLastCalledWith(["windows"]);
	const filters = within(screen.getByRole("group", { name: "Filter by system" }));
	expect(filters.getAllByRole("button")).toHaveLength(4);
	expect(filters.getByRole("button", { name: "Windows", pressed: true })).toBeVisible();
	expect(screen.queryByRole("heading", { name: /Linux/ })).toBeNull();
	const linux = system(/Linux/);
	expect(linux.getAllByRole("button")).toHaveLength(2);
	fireEvent.click(linux.getByRole("button", { name: /Terminal/ }));
	const panel = within(screen.getByRole("dialog"));
	expect(panel.getByText(/--terminal/)).toBeVisible();
	expect(panel.queryByText(/--file-tools/)).toBeNull();
	expect(panel.queryByRole("button", { name: /device/i })).toBeNull();
	expect(add).toHaveBeenCalledTimes(3);
});
test("shared capabilities stay within their system when computing status and opening a device", () => {
	systemCatalog();
	state.devices.push({ ...other, platform: "macos", status: "online" });
	state.instances = [base];
	state.mail = true;
	showDirectory(adapter());
	fireEvent.click(screen.getByRole("radio", { name: "Mail" }));
	expect(screen.queryByRole("button", { name: /Apple Mail/ })).toBeNull();
	fireEvent.click(screen.getByRole("radio", { name: "System" }));
	expect(system(/Windows/).getByRole("button", { name: "Connected · Computer files" })).toBeVisible();
	fireEvent.click(system(/Apple devices/).getByRole("button", { name: "Connect · Computer files" }));
	const panel = within(screen.getByRole("dialog"));
	expect(panel.getByRole("heading", { name: "Laptop" })).toBeVisible();
	expect(panel.getByRole("switch", { name: /Computer files/ })).not.toBeChecked();
	expect(panel.queryByText("Windows PC")).toBeNull();
});
test("the custom section only drafts a Bot request and never grants permissions", () => {
	const draft = vi.fn();
	showDirectory(undefined, draft);
	fireEvent.click(screen.getByRole("radio", { name: "Custom" }));
	expect(screen.getByText("No custom connectors yet")).toBeVisible();
	expect(screen.queryByRole("button", { name: "Device app permissions" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Ask the assistant to create a connector" }));
	expect(draft).toHaveBeenCalledWith(expect.stringContaining("custom connector"));
	expect(state.create).not.toHaveBeenCalled();
});
test("existing Linux terminal grants can be reviewed and revoked from a different device", async () => {
	systemCatalog();
	state.devices = [{ ...other, platform: "linux", status: "online" }];
	state.instances = [
		{
			...base,
			deviceId: other.id,
			currentDevice: false,
			connectorId: "computer-control",
			capabilities: { ...base.capabilities, terminal: true },
		},
	];
	showDirectory(adapter());
	fireEvent.click(screen.getByRole("radio", { name: "System" }));
	fireEvent.click(system(/Linux/).getByRole("button", { name: /Connected · Terminal/ }));
	const panel = within(screen.getByRole("dialog"));
	expect(panel.getByRole("switch")).toBeChecked();
	fireEvent.click(panel.getByRole("switch"));
	await vi.waitFor(() => expect(state.remove).toHaveBeenCalledWith(base.id));
	expect(state.create).not.toHaveBeenCalled();
});

test("saved account identity stays read-only without a live connection indicator", () => {
	state.mail = true;
	state.snapshotUnavailable = true;
	state.accounts = [{ provider: "gmail", enabled: true, status: "connected", email: "account@example.test" }];
	showDirectory();
	fireEvent.click(screen.getByRole("radio", { name: "Mail" }));
	fireEvent.click(screen.getByRole("button", { name: "Gmail" }));
	const dialog = within(screen.getByRole("dialog"));
	expect(dialog.getByRole("button", { name: "account@example.test" })).toBeDisabled();
	expect(dialog.queryByText(/snapshot|status unknown|^connected$/i)).toBeNull();
});

test("connectors authorized on macOS or phone never show as connected on Windows", () => {
	const mac = { ...firstDevice, id: "mac", name: "MacBook Pro", platform: "macos" as const, current: false };
	const phone = { ...firstDevice, id: "phone", name: "Pixel", platform: "android" as const, current: false };
	state.devices = [firstDevice, mac, phone];
	state.catalog = [
		{ id: "local-files", kind: "device", name: "Files", description: "", platforms: ["macos", "windows", "linux"] },
		{
			id: "computer-control",
			kind: "device",
			name: "Control",
			description: "",
			platforms: ["macos", "windows", "linux"],
		},
		{ id: "apple-notes", kind: "device", name: "Notes", description: "", platforms: ["macos"] },
		{ id: "android-photos", kind: "device", name: "Photos", description: "", platforms: ["android"] },
	];
	state.instances = [
		{ ...base, id: "mac-files", deviceId: mac.id, deviceName: mac.name, currentDevice: false },
		{
			...base,
			id: "mac-browser",
			deviceId: mac.id,
			deviceName: mac.name,
			currentDevice: false,
			connectorId: "computer-control",
			capabilities: { ...base.capabilities, browser: true },
		},
		{
			...base,
			id: "mac-notes",
			deviceId: mac.id,
			deviceName: mac.name,
			currentDevice: false,
			connectorId: "apple-notes",
		},
		{
			...base,
			id: "phone-photos",
			deviceId: phone.id,
			deviceName: phone.name,
			currentDevice: false,
			connectorId: "android-photos",
		},
		{
			...base,
			id: "mac-custom",
			deviceId: mac.id,
			deviceName: mac.name,
			currentDevice: false,
			connectorId: "custom:desk",
			name: "Desk",
		},
	];
	showDirectory(adapter());

	for (const name of ["Computer files", "Browser control", "Apple Notes", "Android Photos", "Desk"]) {
		expect(screen.queryByText(name)).toBeNull();
	}
	for (const name of ["Browser control", "Apple Notes", "Android Photos", "Desk", "Computer files"]) {
		search(name);
		expect(screen.getByRole("button", { name: `Connect · ${name}` })).toBeVisible();
	}

	fireEvent.click(screen.getByRole("button", { name: "Connect · Computer files" }));
	const dialog = within(screen.getByRole("dialog"));
	expect(dialog.getByText("Windows PC")).toBeVisible();
	expect(dialog.getByRole("switch", { name: /Computer files/ })).not.toBeChecked();
	fireEvent.click(dialog.getByRole("button", { name: "Change device" }));
	expect(dialog.getByRole("button", { name: /Windows PC/ })).toHaveTextContent("Not connected");
	expect(dialog.getByRole("button", { name: /MacBook Pro/ })).toHaveTextContent("Connected");
	fireEvent.click(dialog.getByRole("button", { name: "Close" }));

	fireEvent.change(screen.getByRole("searchbox"), { target: { value: "files" } });
	expect(screen.getByRole("button", { name: "Connect · Computer files" })).toBeVisible();
	fireEvent.click(screen.getByRole("radio", { name: "System" }));
	expect(system(/Windows/).getByRole("button", { name: "Connect · Computer files" })).toBeVisible();
	expect(system(/Apple devices/).getByRole("button", { name: "Connected · Computer files" })).toBeVisible();
	expect(system(/Apple devices/).getByRole("button", { name: "Connected · Apple Notes" })).toBeVisible();
	expect(system(/Android/).getByRole("button", { name: "Connected · Android Photos" })).toBeVisible();
});

test("a sleeping phone retains its connection while a fully offline album shows its saved authorization", () => {
	const phone = { ...other, platform: "ios" as const, name: "iPhone" };
	state.devices = [{ ...phone, status: "online" }];
	state.catalog = [{ id: "apple-photos", kind: "device", name: "Apple Photos", description: "", platforms: ["ios"] }];
	const album = { ...base, connectorId: "apple-photos" as const, deviceId: phone.id, currentDevice: false };
	state.instances = [album];
	const rerender = showDirectory();
	search("Photos");
	const connected = () => expect(screen.getByRole("button", { name: /^Connected · .*Photos/ })).toBeVisible();
	connected();
	state.instances = [{ ...album, status: "offline" }];
	rerender(undefined);
	connected();
	state.devices = [phone];
	rerender(undefined);
	const offline = () => screen.getByRole("button", { name: /^Authorized, device offline · .*Photos/ });
	expect(offline()).toHaveTextContent("Authorized, device offline");
	fireEvent.click(offline());
	const dialog = within(screen.getByRole("dialog"));
	expect(dialog.getByText(/device dropped offline/i)).toBeVisible();
	expect(state.create).not.toHaveBeenCalled();
	fireEvent.click(dialog.getByRole("button", { name: "Close" }));
	const peer = { ...phone, id: "peer", status: "online" as const };
	state.devices = [phone, peer];
	state.instances.push({ ...album, id: "peer-album", deviceId: peer.id });
	rerender(undefined);
	connected();
	state.devices = [phone];
	state.instances = [];
	rerender(undefined);
	expect(screen.getByRole("button", { name: /^Connect · .*Photos/ })).toBeVisible();
});
