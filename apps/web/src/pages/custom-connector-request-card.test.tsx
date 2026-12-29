// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ConnectorRequestView } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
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
	devices: [] as { id: string; status: "online" | "offline"; topology?: { sameHostWithCurrent?: boolean } }[],
	tauri: true,
	fault: "",
	observe: vi.fn(),
}));

vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useDevices: (options?: { live?: boolean }) => {
		state.observe(options);
		return {
			data: { items: state.devices, snapshotUnavailable: state.fault === "snapshot" },
			isError: state.fault === "error",
			isPaused: state.fault === "paused",
		};
	},
	useConnectorRequestActions: () => ({
		cancel: { mutate: state.cancel, isPending: false, isError: false },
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

test("the card names the device and every tool's read or write in words", () => {
	show(view());
	expect(document.querySelector(".interaction-card-title")).toHaveTextContent("Notes on MacBook Pro");
	expect(screen.getByRole("switch", { name: /Find a note/ })).toBeVisible();
	expect(screen.getByRole("switch", { name: /Add a line/ })).not.toBeChecked();
});

test("on the target device, confirming calls the device's own command with the hash the card shows", async () => {
	state.invoke.mockResolvedValue("ok");
	show(view());
	fireEvent.click(screen.getByRole("button", { name: "Allow" }));
	for (const control of screen.getAllByRole("switch")) expect(control).toBeDisabled();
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

test("another device, or a browser, has no allow: it tells the owner to confirm there", () => {
	state.context = { ownerId: "mem_a", deviceId: "dev_b", sessionId: "ses_b" };
	show(view());
	expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
	expect(document.querySelector(".interaction-card-status")).toHaveTextContent(/On MacBook Pro/);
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
	const refresh = vi.fn();
	state.invoke.mockResolvedValue("ok");
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<CustomConnectorRequestCard row={view()} onRefresh={refresh} />
		</I18nextProvider>,
	);
	fireEvent.click(screen.getByRole("button", { name: "Allow" }));
	fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
	expect(state.invoke).toHaveBeenCalledOnce();
	expect(refresh).toHaveBeenCalledOnce();
});

test("permission changes constrain the device grant and withdrawing polling clears wake", async () => {
	show(view());
	const [lookup, append, wake] = screen.getAllByRole("switch");
	if (!lookup || !append || !wake) throw new Error("permission controls missing");
	expect(wake).not.toBeChecked();
	expect(wake).not.toHaveAttribute("data-focus-proxy");
	expect(lookup.closest("[data-list-row]")).toBeVisible();
	fireEvent.click(wake);
	expect(wake).toBeChecked();
	fireEvent.click(lookup);
	expect(screen.getByRole("button", { name: "Allow" })).toBeDisabled();
	expect(screen.getAllByRole("switch")).toHaveLength(2);
	fireEvent.click(lookup);
	expect(screen.getAllByRole("switch")[2]).not.toBeChecked();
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

test("reject on a different device never invokes the local grant command", () => {
	state.context = null;
	show(view());
	fireEvent.click(screen.getByRole("button", { name: "Don't allow" }));
	expect(state.cancel).toHaveBeenCalledExactlyOnceWith("request");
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
	expect(screen.getByText("Same-host linked")).toBeVisible();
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
