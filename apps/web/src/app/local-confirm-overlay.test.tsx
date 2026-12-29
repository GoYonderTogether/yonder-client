// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ConnectorRequestView, LocalConfirmRequestPayload, ServerEvent } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	read: vi.fn(),
	cancel: vi.fn(),
	invoke: vi.fn(),
	listen: (_event: ServerEvent) => {},
	deviceId: "dev_a",
	lost: false,
}));
vi.mock("../lib/local-files.ts", () => ({
	localFilesSupported: () => true,
	useLocalFilesContext: () => ({ ownerId: "mem_self", deviceId: state.deviceId, sessionId: "ses_a" }),
	invokeLocalFiles: state.invoke,
}));
vi.mock("./browser-permission.tsx", () => ({ BrowserPermission: () => null }));
vi.mock("../pages/setting-action.tsx", () => ({ settingPath: () => null }));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useData: () => ({
		realtime: {
			subscribeEvents: (cb: typeof state.listen) => {
				state.listen = cb;
				return () => {};
			},
		},
	}),
	useConnectorRequest: () => ({ data: row, isPending: false, isPaused: state.lost, refetch: state.read }),
	useConnectorRequestActions: () => ({ cancel: { mutateAsync: state.cancel } }),
}));

import { LocalConfirmOverlay } from "./local-confirm-overlay.tsx";

const manifest = {
	id: "journal",
	name: "Journal",
	description: "Sync journal text.",
	brand: "notes",
	tools: [
		{ name: "query", mode: "query" as const, input: {}, description: "Read recent entries." },
		{ name: "amend", mode: "act" as const, input: {}, description: "Add an entry." },
	],
	poll: { tool: "query", everySeconds: 90, reason: "Fresh entries" },
	events: {
		entry: {
			level: 0 as const,
			weight: 0 as const,
			visibility: "private" as const,
			timeline: "direct" as const,
			reason: "Archive.",
			recordFormat: "text" as const,
		},
	},
};
const custom = {
	slug: manifest.id,
	name: manifest.name,
	description: manifest.description,
	entrySha256: "a".repeat(64),
	revision: 1,
	allowedTools: ["query"],
	pollTool: "query",
	recordEvents: ["entry"],
	allowWake: true,
};
const row: ConnectorRequestView = {
	id: "req_a",
	state: "pending",
	deviceId: null,
	deviceName: null,
	connectorIds: ["custom:journal"],
	reason: "",
	connectionIds: [],
	failure: null,
	proposal: {
		connectorId: "custom:journal",
		slug: custom.slug,
		manifest,
		deviceId: "dev_a",
		deviceName: "Laptop",
		revision: 1,
		entrySha256: custom.entrySha256,
	},
};
function send(overrides: Partial<LocalConfirmRequestPayload> = {}) {
	const request: LocalConfirmRequestPayload = {
		handoffId: "hnd_a",
		sourceDeviceName: "Browser",
		sourceSessionId: "ses_b",
		targetId: row.id,
		kind: "custom_connector",
		expiresAt: new Date(Date.now() + 120000).toISOString(),
		custom,
		...overrides,
	};
	act(() => state.listen({ type: "local_confirm.requested", request } as ServerEvent));
}
const button = (name: string) => screen.getByRole("button", { name });
beforeEach(() => {
	vi.resetAllMocks();
	state.read.mockResolvedValue({ isSuccess: true, data: row });
	state.invoke.mockResolvedValue("ok");
	state.deviceId = "dev_a";
	state.lost = false;
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<MemoryRouter>
				<LocalConfirmOverlay />
			</MemoryRouter>
		</I18nextProvider>,
	);
});

test("the target verifies the card and ignores an unsupported wake flag from an older browser", async () => {
	send();
	expect(screen.getByText(/every 90 seconds/)).toHaveTextContent("personal cloud");
	expect(screen.getByText("Read recent entries.")).toBeVisible();
	expect(screen.queryByText("Add an entry.")).toBeNull();
	fireEvent.click(button("Confirm & allow"));
	await waitFor(() =>
		expect(state.invoke).toHaveBeenCalledWith(
			"custom_connector_confirm",
			expect.objectContaining({
				confirm: expect.objectContaining({ allowedTools: ["query"], recordEvents: ["entry"], allowWake: false }),
			}),
		),
	);
	expect(state.read).toHaveBeenCalledOnce();
	expect(state.cancel).not.toHaveBeenCalled();
});
test("retry replaces this handoff, and closing the dialog never declines the card", async () => {
	send();
	send({ handoffId: "hnd_b", custom: { ...custom, allowedTools: ["amend"] } });
	expect(screen.getByText("Add an entry.")).toBeVisible();
	expect(screen.queryByText(/every 90 seconds/)).toBeNull();
	fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
	await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	expect(state.cancel).not.toHaveBeenCalled();
	expect(state.read).not.toHaveBeenCalled();
});
test("only explicit denial of the current proposal cancels it", async () => {
	send();
	fireEvent.click(button("Deny"));
	await waitFor(() => expect(state.cancel).toHaveBeenCalledExactlyOnceWith(row.id));
	expect(state.read).toHaveBeenCalledOnce();
});
test.each(["expired", "wrong device", "hash", "revision", "scope", "tool", "offline"])(
	"a %s handoff allows neither decision",
	(fault) => {
		if (fault === "wrong device") state.deviceId = "dev_elsewhere";
		state.lost = fault === "offline";
		const grant = { ...custom };
		if (fault === "hash") grant.entrySha256 = "b".repeat(64);
		if (fault === "revision") grant.revision++;
		if (fault === "scope") grant.recordEvents = ["other"];
		if (fault === "tool") grant.allowedTools = ["unexpected"];
		send({ custom: grant, ...(fault === "expired" ? { expiresAt: new Date(0).toISOString() } : {}) });
		expect(button("Deny")).toBeDisabled();
		expect(button("Confirm & allow")).toBeDisabled();
		expect(state.cancel).not.toHaveBeenCalled();
		expect(state.invoke).not.toHaveBeenCalledWith("custom_connector_confirm", expect.anything());
	},
);
test.each(["Deny", "Confirm & allow"])("the server can settle the card before %s completes", async (label) => {
	state.read.mockResolvedValue({ isSuccess: true, data: { ...row, state: "cancelled" } });
	send();
	fireEvent.click(button(label));
	await screen.findByRole("alert");
	expect(state.cancel).not.toHaveBeenCalled();
	expect(state.invoke).not.toHaveBeenCalledWith("custom_connector_confirm", expect.anything());
});
