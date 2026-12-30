// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ConnectorRequestView } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

/**
 * The Bot-written connector's card (20261128-people-archive 03 §2). Confirmation happens on the
 * target device, so this card must never offer the in-app allow on a non-target screen, and on the
 * target it must call the device's own confirm command with the hash the card displays.
 */
const state = vi.hoisted(() => ({
	context: { ownerId: "mem_a", deviceId: "dev_a", sessionId: "ses_a" } as {
		ownerId: string;
		deviceId: string;
		sessionId: string;
	} | null,
	invoke: vi.fn(),
	cancel: vi.fn(),
	handoffLocal: vi.fn(),
	focusDesktop: vi.fn(),
	resume: vi.fn(),
	details: vi.fn(),
	connections: vi.fn(),
	devices: [] as { id: string; status: "online" | "offline"; topology?: { sameHostWithCurrent?: boolean } }[],
	tauri: true,
	fault: "",
	observe: vi.fn(),
}));

vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useConnectors: state.connections,
	useApi: () => ({ customConnectorDetails: state.details }),
	useDevices: (options?: { live?: boolean }) => {
		state.observe(options);
		return {
			data: { items: state.devices, snapshotUnavailable: state.fault === "snapshot" },
			isError: state.fault === "error",
			isPaused: state.fault === "paused",
		};
	},
	useConnectorRequestActions: () => ({
		resume: { mutate: state.resume, isPending: false, isError: false },
		cancel: { mutateAsync: state.cancel, isPending: false, isError: false },
		handoffLocal: { mutateAsync: state.handoffLocal, isPending: false, isError: false },
	}),
}));
vi.mock("../lib/host-bridge-runtime.tsx", () => ({
	focusSameHostDesktop: state.focusDesktop,
}));
vi.mock("../lib/keychain.ts", () => ({
	isTauri: () => state.tauri,
}));
vi.mock("../lib/local-files.ts", () => ({
	invokeLocalFiles: state.invoke,
	useLocalFilesContext: () => state.context,
}));
vi.mock("../lib/custom-connectors-runtime.tsx", async (original) => {
	const actual = await original<typeof import("../lib/custom-connectors-runtime.tsx")>();
	return { ...actual, customConnectorsSupported: () => state.tauri };
});

import { CustomConnectorRequestCard } from "./custom-connector-request-card.tsx";

const manifest = {
	id: "notes",
	name: "Notes",
	description: "Reads the notes app.",
	brand: "notes",
	tools: [
		{ name: "lookup", description: "Find a note.", mode: "query" as const, input: {} },
		{ name: "append", description: "Add a line.", mode: "act" as const, input: {} },
	],
	events: {
		note: {
			level: 1 as const,
			timeline: "direct" as const,
			weight: 1 as const,
			visibility: "private" as const,
			reason: "Notes.",
		},
	},
	poll: { tool: "lookup", everySeconds: 60, reason: "Cheap." },
};

function view(overrides: Partial<ConnectorRequestView> = {}): ConnectorRequestView {
	return {
		id: "request",
		connectorIds: ["custom:notes"],
		reason: "To read your notes",
		state: "pending",
		deviceId: "dev_a",
		deviceName: "MacBook Pro",
		connectionIds: ["con_c"],
		failure: null,
		proposal: {
			connectorId: "custom:notes",
			slug: "notes",
			manifest,
			entrySha256: "a".repeat(64),
			revision: 1,
			deviceId: "dev_a",
			deviceName: "MacBook Pro",
		},
		...overrides,
	};
}

function show(row: ConnectorRequestView) {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<CustomConnectorRequestCard row={row} />
		</I18nextProvider>,
	);
}

beforeEach(() => {
	vi.resetAllMocks();
	state.context = { ownerId: "mem_a", deviceId: "dev_a", sessionId: "ses_a" };
	state.devices = [];
	state.tauri = true;
	state.fault = "";
});

function showContinuation(
	overrides: Partial<ConnectorRequestView> = {},
	grant: object = {},
	snapshotUnavailable = false,
) {
	state.connections.mockReturnValue({
		isSuccess: true,
		data: {
			items: [{ id: "con_c", connectorId: "custom:notes", revision: 1, deviceId: "dev_a", ...grant }],
			snapshotUnavailable,
		},
	});
	return render(
		<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
			<MemoryRouter>
				<I18nextProvider i18n={createI18n("zh-CN")}>
					<CustomConnectorRequestCard row={view({ state: "granted", continuation: "failed", ...overrides })} />
				</I18nextProvider>
			</MemoryRouter>
		</QueryClientProvider>,
	);
}

test.each([
	["2026-12-29T04:05:00Z", true, "Bot 上次没能完成接入检查。继续时会沿用这次授权，已收录的记录会保留。"],
	[null, true, "Bot 上次没能完成接入检查。可以继续检查，无需再次授权。"],
	["2026-12-29T04:05:00Z", false, "Bot 上次没能完成接入检查。可以继续检查，无需再次授权。"],
] as const)(
	"retry only the failed continuation, last event %s and text-only %s",
	async (lastEventAt, textOnly, label) => {
		state.context = null;
		state.details.mockResolvedValue({
			manifest: textOnly ? { ...manifest, events: { note: { recordFormat: "text" } } } : manifest,
			lastEventAt,
			pollFailed: true,
		});
		showContinuation();
		expect(await screen.findByText(label)).toBeVisible();
		expect(state.details).toHaveBeenCalledWith("con_c");
		const button = screen.getByRole("button", { name: "继续检查" });
		fireEvent.click(button);
		fireEvent.click(button);
		expect(state.resume).toHaveBeenCalledExactlyOnceWith("request", expect.anything());
		expect(state.invoke).not.toHaveBeenCalled();
		expect(state.cancel).not.toHaveBeenCalled();
		expect(state.handoffLocal).not.toHaveBeenCalled();
	},
);

test.each([{ id: "another" }, { revision: 2 }, { connectorId: "custom:other" }, { deviceId: "other" }])(
	"a replacement grant %o can only open settings",
	(grant) => {
		showContinuation({}, grant);
		expect(screen.getByText("授权范围已变化，请先查看当前连接。")).toBeVisible();
		expect(screen.getByRole("link", { name: "查看连接" })).toHaveAttribute("href", "/me/connectors");
		expect(screen.queryByRole("button", { name: "继续检查" })).toBeNull();
		expect(state.details).not.toHaveBeenCalled();
	},
);

test.each([
	[{ continuation: "pending" }, "已授权，等待 Bot 完成检查"],
	[{ continuationFailure: "target_unavailable" }, "无法从这张卡继续检查。可以在对话里让 Bot 核对接入进度。"],
	[{ continuationFailure: "grant_changed" }, "授权范围已变化，请先查看当前连接。"],
] as const)("automatic or terminal state %o never offers another authorization", (overrides, label) => {
	showContinuation(overrides);
	expect(screen.getByText(label)).toBeVisible();
	expect(screen.queryByRole("button", { name: "继续检查" })).toBeNull();
	expect(state.details).not.toHaveBeenCalled();
	expect(state.invoke).not.toHaveBeenCalled();
});

test("an unavailable snapshot cannot promise that the old grant is still valid", () => {
	showContinuation({}, {}, true);
	expect(screen.queryByText(/无需再次授权/)).toBeNull();
	expect(screen.queryByRole("button", { name: "继续检查" })).toBeNull();
	expect(state.details).not.toHaveBeenCalled();
});

test("a failed receipt read offers a refresh without authorizing or resuming", async () => {
	state.details.mockRejectedValue(new Error("unavailable"));
	showContinuation();
	await screen.findByText(/加载失败|无法加载/);
	expect(screen.queryByText(/无需再次授权/)).toBeNull();
	expect(screen.queryByRole("button", { name: "继续检查" })).toBeNull();
	expect(state.invoke).not.toHaveBeenCalled();
	expect(state.resume).not.toHaveBeenCalled();
});

test("the card names the device and every tool's read or write in words", () => {
	show(view());
	expect(document.querySelector(".interaction-card-title")).toHaveTextContent("Notes on MacBook Pro");
	expect(screen.getByRole("checkbox", { name: /Find a note/ })).toBeVisible();
	expect(screen.getByRole("checkbox", { name: /Add a line/ })).not.toBeChecked();
});

test("on the target device, confirming calls the device's own command with the hash the card shows", async () => {
	state.invoke.mockResolvedValue("ok");
	show(view());
	fireEvent.click(screen.getByRole("button", { name: "Allow" }));
	for (const control of screen.getAllByRole("checkbox")) expect(control).toBeDisabled();
	await waitFor(() =>
		expect(state.invoke).toHaveBeenCalledWith("custom_connector_confirm", {
			context: state.context,
			confirm: {
				allowedTools: ["lookup"],
				pollTool: "lookup",
				allowWake: false,
				connectionId: "con_c",
				revision: 1,
				slug: "notes",
				entrySha256: "a".repeat(64),
			},
		}),
	);
});

test("the shell receives only the private record types declared in this proposal", async () => {
	const row = view();
	if (!row.proposal) throw new Error("missing fixture");
	row.proposal.manifest = {
		...manifest,
		events: { ...manifest.events, journal: { ...manifest.events.note, recordFormat: "text" } },
	};
	show(row);
	fireEvent.click(screen.getByRole("button", { name: "Allow" }));
	await waitFor(() =>
		expect(state.invoke).toHaveBeenCalledWith(
			"custom_connector_confirm",
			expect.objectContaining({ confirm: expect.objectContaining({ recordEvents: ["journal"] }) }),
		),
	);
});

test("a re-proposal confirms at the card's own revision and hash, never a guessed 1", async () => {
	state.invoke.mockResolvedValue("ok");
	show(
		view({
			connectionIds: [],
			proposal: {
				connectorId: "custom:notes",
				slug: "notes",
				manifest,
				entrySha256: "b".repeat(64),
				revision: 2,
				deviceId: "dev_a",
				deviceName: "MacBook Pro",
			},
		}),
	);
	fireEvent.click(screen.getByRole("button", { name: "Allow" }));
	await waitFor(() =>
		expect(state.invoke).toHaveBeenCalledWith("custom_connector_confirm", {
			context: state.context,
			confirm: {
				allowedTools: ["lookup"],
				pollTool: "lookup",
				allowWake: false,
				revision: 2,
				slug: "notes",
				entrySha256: "b".repeat(64),
			},
		}),
	);
});

test("an unverified device shows both decisions disabled and directs the owner to the target", () => {
	state.context = { ownerId: "mem_a", deviceId: "dev_b", sessionId: "ses_b" };
	show(view());
	expect(screen.getByRole("button", { name: "Allow" })).toBeDisabled();
	expect(screen.getByRole("button", { name: "Don't allow" })).toBeDisabled();
	expect(document.querySelector(".interaction-card-status")).toHaveTextContent(/on MacBook Pro/);
});

test("a changed package is a plain sentence, not an error code", async () => {
	state.invoke.mockRejectedValue(new Error("needs_reauth"));
	show(view());
	fireEvent.click(screen.getByRole("button", { name: "Allow" }));
	await waitFor(() => expect(screen.getByText(/files changed since this card was written/)).toBeVisible());
	expect(screen.queryByRole("button")).toBeNull();
});

test("a settled card shows its state and no action", () => {
	show(view({ state: "granted" }));
	expect(screen.getByText("Allowed")).toBeVisible();
	expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
});

test("after local confirmation retry only refreshes the server receipt", async () => {
	const refresh = vi.fn().mockResolvedValue(view());
	state.invoke.mockResolvedValue("ok");
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<CustomConnectorRequestCard row={view()} onRefresh={refresh} />
		</I18nextProvider>,
	);
	fireEvent.click(screen.getByRole("button", { name: "Allow" }));
	fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
	expect(state.invoke).toHaveBeenCalledOnce();
	expect(refresh).toHaveBeenCalledTimes(2);
});

test("permission changes constrain the device grant and withdrawing polling clears wake", async () => {
	show(wakeView());
	const lookup = screen.getByRole("checkbox", { name: /Find a note/ });
	const append = screen.getByRole("checkbox", { name: /Add a line/ });
	const wake = screen.getByRole("checkbox", { name: /alert me/ });
	expect(wake).not.toBeChecked();
	expect(screen.getByText("1 of 3 selected")).toBeVisible();
	expect(wake).not.toHaveAttribute("data-focus-proxy");
	expect(lookup.closest("[data-list-row]")).toBeVisible();
	fireEvent.click(wake);
	expect(wake).toBeChecked();
	expect(screen.getByText("2 of 3 selected")).toBeVisible();
	fireEvent.click(lookup);
	expect(screen.getByRole("button", { name: "Allow" })).toBeDisabled();
	expect(screen.getAllByRole("checkbox")).toHaveLength(2);
	expect(screen.getByText("0 of 2 selected")).toBeVisible();
	fireEvent.click(lookup);
	expect(screen.getAllByRole("checkbox")[2]).not.toBeChecked();
	fireEvent.click(lookup);
	fireEvent.click(append);
	fireEvent.click(screen.getByRole("button", { name: "Allow" }));
	await waitFor(() =>
		expect(state.invoke).toHaveBeenCalledWith(
			"custom_connector_confirm",
			expect.objectContaining({ confirm: expect.objectContaining({ allowedTools: ["append"], allowWake: false }) }),
		),
	);
});

test("a tap on either decision on another device performs no action", () => {
	state.context = null;
	show(view());
	fireEvent.click(screen.getByRole("button", { name: "Don't allow" }));
	fireEvent.click(screen.getByRole("button", { name: "Allow" }));
	expect(screen.queryByRole("checkbox")).toBeNull();
	expect(state.cancel).not.toHaveBeenCalled();
	expect(state.handoffLocal).not.toHaveBeenCalled();
	expect(state.invoke).not.toHaveBeenCalled();
});

test("on a verified same-host browser, unlocks choices and triggers desktop local confirmation handoff", async () => {
	state.tauri = false;
	state.context = null;
	state.devices = [{ id: "dev_a", status: "online", topology: { sameHostWithCurrent: true } }];
	state.handoffLocal.mockResolvedValue({
		ok: true,
		handoffId: "hnd_1",
		focusNonce: "nonce_123",
		bridgePort: 45974,
		expiresAt: "2026-12-16T00:01:00.000Z",
	});
	show(view());
	expect(screen.getByText(/Choose access here/)).toBeVisible();
	const deny = screen.getByRole("button", { name: "Don't allow" });
	expect(deny).toBeDisabled();
	fireEvent.click(deny);
	expect(state.cancel).not.toHaveBeenCalled();
	const btn = screen.getByRole("button", { name: "Confirm on desktop" });
	expect(btn).toBeEnabled();
	fireEvent.click(btn);
	await waitFor(() =>
		expect(state.handoffLocal).toHaveBeenCalledWith({
			id: "request",
			body: {
				deviceId: "dev_a",
				revision: 1,
				entrySha256: "a".repeat(64),
				allowedTools: ["lookup"],
				allowWake: false,
			},
		}),
	);
	expect(state.focusDesktop).toHaveBeenCalledWith(45974, "nonce_123");
	expect(
		await screen.findByText((_, el) =>
			Boolean(
				el?.matches(".interaction-card-status") && el.textContent?.includes("Confirmation opened on MacBook Pro"),
			),
		),
	).toBeVisible();
	expect(state.invoke).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Open again" }));
	await waitFor(() => expect(state.handoffLocal).toHaveBeenCalledTimes(2));
	expect(state.handoffLocal.mock.calls[1]).toEqual(state.handoffLocal.mock.calls[0]);
	expect(state.cancel).not.toHaveBeenCalled();
});

test("a desktop receipt follows its device, even after a failed snapshot and a same-name replacement", () => {
	const target = { id: "dev_a", name: "MacBook Pro", status: "online" as const, platform: "macos" };
	const other = { ...target, id: "dev_b", status: "offline" as const };
	state.devices = [other, target];
	const row = view({ state: "granted" });
	const card = show(row);
	const redraw = () =>
		card.rerender(
			<I18nextProvider i18n={createI18n("en")}>
				<CustomConnectorRequestCard row={row} />
			</I18nextProvider>,
		);
	expect(state.observe).not.toHaveBeenCalledWith({ live: true });
	fireEvent.click(screen.getByRole("button", { name: "MacBook Pro · Online" }));
	expect(state.observe).toHaveBeenCalledWith({ live: true });
	for (const fault of ["error", "paused", "snapshot"]) {
		state.fault = fault;
		redraw();
		expect(screen.getByRole("dialog")).toHaveTextContent("Status unknown");
	}
	state.fault = "";
	state.devices = [other];
	redraw();
	expect(screen.getByRole("dialog")).toHaveTextContent("Status unknown");
	state.devices = [other, target];
	redraw();
	expect(screen.getByRole("dialog")).toHaveTextContent("Online");
	fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
	state.observe.mockClear();
	redraw();
	expect(state.observe).not.toHaveBeenCalledWith({ live: true });
	expect(screen.getByText("Allowed")).toBeVisible();
	expect(state.invoke).not.toHaveBeenCalled();
});

test.each(["error", "paused", "snapshot"])("a %s snapshot cannot authorize a cached same-host handoff", (fault) => {
	state.tauri = false;
	state.context = null;
	state.devices = [{ id: "dev_a", status: "online", topology: { sameHostWithCurrent: true } }];
	state.fault = fault;
	show(view());
	expect(screen.queryByRole("button", { name: "Confirm on desktop" })).toBeNull();
	expect(state.handoffLocal).not.toHaveBeenCalled();
});

function wakeView() {
	const row = view();
	if (!row.proposal) throw new Error("missing proposal");
	const eligible = { ...manifest.events.note, weight: 3 as const, reason: "A deadline changed." };
	row.proposal.manifest = {
		...manifest,
		events: {
			changed: eligible,
			duplicate: { ...eligible, reason: " A deadline changed. " },
			low: manifest.events.note,
			full: { ...eligible, recordFormat: "text", reason: "Archive text." },
			open: { ...eligible, visibility: "public", reason: "Public event." },
			zero: { ...eligible, level: 0, reason: "Archive event." },
		},
	};
	return row;
}

test("the reminder names only eligible private changes and can be explicitly granted", async () => {
	show(wakeView());
	expect(screen.getAllByText("A deadline changed.")).toHaveLength(1);
	for (const reason of ["Public event.", "Archive event.", "Archive text.", "Notes."])
		expect(screen.queryByText(reason)).toBeNull();
	expect(screen.getByText(/personal cloud/)).toBeVisible();
	expect(screen.getByText(/After the initial sync/)).toBeVisible();
	fireEvent.click(screen.getByText("Which changes qualify?"));
	expect(screen.getByText(/last 15 minutes/)).toBeVisible();
	fireEvent.click(screen.getByRole("checkbox", { name: /alert me/ }));
	fireEvent.click(screen.getByRole("button", { name: "Allow" }));
	await waitFor(() =>
		expect(state.invoke).toHaveBeenCalledWith(
			"custom_connector_confirm",
			expect.objectContaining({ confirm: expect.objectContaining({ allowWake: true, recordEvents: ["full"] }) }),
		),
	);
});

test("a records-only connector has no immediate alert, and the cloud disclosure follows polling", async () => {
	const row = view();
	if (!row.proposal) throw new Error("missing proposal");
	row.proposal.manifest = {
		...manifest,
		description: "Automatically uploads text.",
		allowWake: true,
		events: { record: { ...manifest.events.note, weight: 3, recordFormat: "text" } },
	};
	show(row);
	expect(screen.queryByRole("checkbox", { name: /alert me/ })).toBeNull();
	expect(screen.getByText(/personal cloud/)).toHaveTextContent("every minute");
	fireEvent.click(screen.getByRole("checkbox", { name: /Find a note/ }));
	expect(screen.queryByText(/personal cloud/)).toBeNull();
	expect(screen.getByText(/Automatic reading is off/)).toBeVisible();
	expect(screen.getByText("View the original connector description").closest("details")).not.toHaveAttribute("open");
	expect(screen.getByText("Automatically uploads text.")).not.toBeVisible();
	fireEvent.click(screen.getByRole("checkbox", { name: /Add a line/ }));
	fireEvent.click(screen.getByRole("button", { name: "Allow" }));
	await waitFor(() =>
		expect(state.invoke).toHaveBeenCalledWith(
			"custom_connector_confirm",
			expect.objectContaining({ confirm: expect.objectContaining({ allowWake: false, allowedTools: ["append"] }) }),
		),
	);
});

test("on its target the actual decline is still available after deselecting everything", async () => {
	show(view());
	fireEvent.click(screen.getByRole("checkbox", { name: /Find a note/ }));
	fireEvent.click(screen.getByRole("button", { name: "Don't allow" }));
	await waitFor(() => expect(state.cancel).toHaveBeenCalledExactlyOnceWith("request"));
	expect(state.invoke).not.toHaveBeenCalled();
});

test.each(["Allow", "Don't allow"])("a superseded request cannot be acted on via %s", async (label) => {
	const changed = view();
	if (!changed.proposal) throw new Error("missing proposal");
	changed.proposal.revision++;
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<CustomConnectorRequestCard row={view()} onRefresh={async () => changed} />
		</I18nextProvider>,
	);
	fireEvent.click(screen.getByRole("button", { name: label }));
	await screen.findByRole("alert");
	expect(state.invoke).not.toHaveBeenCalled();
	expect(state.cancel).not.toHaveBeenCalled();
});

test.each(["granted", "cancelled"] as const)("a %s receipt can be expanded without reopening a grant", (status) => {
	show(view({ state: status }));
	fireEvent.click(screen.getByText("Review requested access"));
	expect(screen.getByText("Reads the notes app.")).toBeVisible();
	expect(screen.queryByRole("checkbox")).toBeNull();
	expect(screen.queryByRole("button", { name: "Don't allow" })).toBeNull();
});
