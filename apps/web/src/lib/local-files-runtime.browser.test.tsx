// @vitest-environment jsdom
import { act, render, waitFor } from "@testing-library/react";
import type { ConnectorBrowserCapabilities, ConnectorCommand, ConnectorCommandResult } from "@yonder/protocol";
import { afterEach, beforeEach, expect, test } from "vitest";
import { setup } from "./local-files-runtime.mock.ts";

import { LocalFilesRuntime } from "./local-files-runtime.tsx";
import { selectTaskBrowserEngine } from "./task-browser-engines.ts";

beforeEach(() => setup.conversations.mockResolvedValue({ items: [] }));

afterEach(() => {
	setup.submit.mockClear();
	setup.realtime.send.mockClear();
	setup.invoke.mockReset();
	setup.executeBrowser.mockReset();
	setup.cancelBrowser.mockClear();
	setup.executeShell.mockReset();
	setup.beginTrayWork.mockClear();
	setup.query.getQueryData.mockReset();
	setup.conversations.mockReset();
	setup.account.current = setup.context;
	setup.resetConnections();
	setup.status("open");
});

const browser = {
	id: "con_browser",
	deviceId: "dev_a",
	revision: 3,
	connectorId: "computer-control",
	scope: "device",
	capabilities: { fileTools: false, terminal: false, browser: true, desktop: false },
} as const;

function command(overrides: Partial<ConnectorCommand> = {}): ConnectorCommand {
	return {
		id: "cmd_browser",
		connectionId: browser.id,
		deviceId: browser.deviceId,
		connectorId: browser.connectorId,
		scope: browser.scope,
		capabilities: browser.capabilities,
		revision: browser.revision,
		origin: { conversationId: "cnv_task", botId: "bot_task" },
		operation: "browser_status",
		path: "",
		args: {},
		expiresAt: new Date(Date.now() + 15000).toISOString(),
		...overrides,
	};
}

function dispatch(value: ConnectorCommand) {
	return act(() =>
		setup.event({ type: "connector.command", eventId: value.id, at: new Date().toISOString(), command: value }),
	);
}

test("a browser command runs on the device and its result goes back unchanged", async () => {
	setup.connections.set([browser]);
	setup.invoke.mockImplementation(async (name: string) =>
		name === "local_files_ready" ? [{ id: browser.id, revision: browser.revision }] : undefined,
	);
	setup.executeBrowser.mockResolvedValue({
		ok: true,
		result: { kind: "browser_status", installed: true, daemonRunning: true, connected: true, browsers: [], hint: "ok" },
	});
	const { unmount } = render(<LocalFilesRuntime />);
	await waitFor(() => expect(setup.realtime.send).toHaveBeenCalled());
	dispatch(command());
	await waitFor(() => expect(setup.submit).toHaveBeenCalledOnce());
	const [id, result] = setup.submit.mock.calls[0] as unknown as [string, { ok: boolean; result: { kind: string } }];
	expect(id).toBe("cmd_browser");
	expect(result).toMatchObject({ ok: true, result: { kind: "browser_status" } });
	// The native call carries the command the server dispatched, with the expiry as a number.
	const [context, sent] = setup.executeBrowser.mock.calls[0] as [
		unknown,
		{ operation: string; expiresAtMs: number; origin: ConnectorCommand["origin"] },
	];
	expect(context).toEqual(setup.context);
	expect(sent.operation).toBe("browser_status");
	expect(sent.origin).toEqual(command().origin);
	expect(typeof sent.expiresAtMs).toBe("number");
	expect(setup.invoke).not.toHaveBeenCalledWith("local_files_execute", expect.anything());
	unmount();
});

test("a browser command on a grant without browser control is refused before the device is asked", async () => {
	setup.connections.set([
		{
			...browser,
			id: "con_write",
			capabilities: { fileTools: true, terminal: false, browser: false, desktop: false },
			revision: 4,
		},
	]);
	setup.invoke.mockImplementation(async (name: string) =>
		name === "local_files_ready" ? [{ id: "con_write", revision: 4 }] : undefined,
	);
	const { unmount } = render(<LocalFilesRuntime />);
	await waitFor(() => expect(setup.realtime.send).toHaveBeenCalled());
	dispatch(
		command({
			connectionId: "con_write",
			capabilities: { fileTools: true, terminal: false, browser: false, desktop: false },
			revision: 4,
		}),
	);
	await waitFor(() =>
		expect(setup.submit).toHaveBeenCalledWith("cmd_browser", { ok: false, error: "permission_denied" }),
	);
	expect(setup.executeBrowser).not.toHaveBeenCalled();
	unmount();
});

test("the browser errors the device reports reach the server as themselves", async () => {
	setup.connections.set([browser]);
	setup.invoke.mockImplementation(async (name: string) =>
		name === "local_files_ready" ? [{ id: browser.id, revision: browser.revision }] : undefined,
	);
	setup.executeBrowser.mockRejectedValue(new Error("browser_not_installed"));
	const { unmount } = render(<LocalFilesRuntime />);
	await waitFor(() => expect(setup.realtime.send).toHaveBeenCalled());
	dispatch(
		command({
			origin: { conversationId: "cnv_task", botId: "bot_task", taskId: "run_task" },
			operation: "browser_navigate",
			args: { sessionId: "aa11", url: "https://x.test" },
		}),
	);
	await waitFor(() =>
		expect(setup.submit).toHaveBeenCalledWith("cmd_browser", { ok: false, error: "browser_not_installed" }),
	);
	unmount();
});

test("a freshly stored browser grant requires the exact revision before the list refreshes", async () => {
	setup.connections.set([]);
	const reply: ConnectorCommandResult = { ok: false, error: "browser_disconnected" };
	setup.executeBrowser.mockResolvedValue(reply);
	const { unmount } = render(<LocalFilesRuntime />);
	const { id, connectorId, scope, revision, capabilities } = browser;
	act(() =>
		setup.event({
			type: "connector.grant.request",
			eventId: "evt_grant",
			at: new Date().toISOString(),
			requestId: "req_browser",
			grants: [{ connectionId: id, connectorId, scope, revision, capabilities }],
		}),
	);
	await waitFor(() =>
		expect(setup.invoke).toHaveBeenCalledWith("local_files_ready", {
			context: setup.context,
			connections: [{ id, revision }],
		}),
	);
	dispatch(command({ id: "stale", revision: revision - 1 }));
	await waitFor(() => expect(setup.submit).toHaveBeenCalledWith("stale", { ok: false, error: "permission_denied" }));
	expect(setup.executeBrowser).not.toHaveBeenCalled();
	dispatch(command());
	await waitFor(() => expect(setup.submit).toHaveBeenCalledWith("cmd_browser", reply));
	// A lagging server list cannot roll back local readiness. A later revision replaces it.
	for (const [listedRevision, expected] of [
		[revision - 1, revision],
		[revision + 1, revision + 1],
	] as const) {
		await act(async () => setup.connections.set([{ ...browser, revision: listedRevision }]));
		expect(setup.invoke).toHaveBeenLastCalledWith("local_files_ready", {
			context: setup.context,
			connections: [{ id, revision: expected }],
		});
		const commandId = `cmd_${listedRevision}`;
		dispatch(command({ id: commandId, revision: expected }));
		await waitFor(() => expect(setup.submit).toHaveBeenCalledWith(commandId, reply));
	}
	dispatch(command({ id: "superseded" }));
	expect(setup.submit).toHaveBeenCalledWith("superseded", { ok: false, error: "permission_denied" });
	expect(setup.executeBrowser).toHaveBeenCalledTimes(3);
	unmount();
});

test("stopping the round marks the browser command, not a shell or file job", async () => {
	setup.connections.set([browser]);
	setup.invoke.mockImplementation(async (name: string) =>
		name === "local_files_ready" ? [{ id: browser.id, revision: browser.revision }] : undefined,
	);
	setup.executeBrowser.mockImplementation(() => new Promise(() => {}));
	const { unmount } = render(<LocalFilesRuntime />);
	await waitFor(() => expect(setup.realtime.send).toHaveBeenCalled());
	dispatch(command());
	await waitFor(() => expect(setup.executeBrowser).toHaveBeenCalledOnce());
	act(() =>
		setup.event({
			type: "connector.command.cancelled",
			eventId: "evt_cancel",
			at: new Date().toISOString(),
			commandId: "cmd_browser",
		}),
	);
	expect(setup.cancelBrowser).toHaveBeenCalledWith("cmd_browser");
	expect(setup.cancelShell).not.toHaveBeenCalled();
	unmount();
});

test("engine selection reports scoped features and only a task-bound command can use them", async () => {
	setup.connections.set([browser]);
	let external = false;
	setup.invoke.mockImplementation(async (name: string) => {
		if (name === "task_browser_select_engine") external = true;
		if (name === "local_files_ready") {
			const capabilities: ConnectorBrowserCapabilities = external
				? {
						browserFeatures: ["provider_selection"],
					}
				: {};
			return [{ id: browser.id, revision: browser.revision, toolsVersion: 10, ...capabilities }];
		}
	});
	const reply: ConnectorCommandResult = {
		ok: true,
		result: { kind: "browser_session", sessionId: "window", sessions: [], provider: "browserskill_chrome" },
	};
	setup.executeBrowser.mockResolvedValue(reply);
	const { unmount } = render(<LocalFilesRuntime />);
	await waitFor(() => expect(setup.realtime.send).toHaveBeenCalled());
	await act(() => selectTaskBrowserEngine({ engine: "chrome", browserId: "profile", privateMode: false }));
	await waitFor(() =>
		expect(setup.realtime.send).toHaveBeenLastCalledWith({
			type: "connector.ready",
			connections: [
				{
					id: browser.id,
					revision: browser.revision,
					toolsVersion: 10,

					browserFeatures: ["provider_selection"],
				},
			],
		}),
	);
	dispatch(
		command({ id: "missing-task", operation: "browser_navigate", args: { sessionId: "window", direction: "back" } }),
	);
	await waitFor(() =>
		expect(setup.submit).toHaveBeenCalledWith("missing-task", { ok: false, error: "permission_denied" }),
	);
	expect(setup.executeBrowser).not.toHaveBeenCalled();
	const origin = { conversationId: "cnv_task", botId: "bot_task", taskId: "run_task" };
	for (const provider of ["builtin", undefined] as const) {
		const id = `unsupported-${provider ?? "default"}`;
		dispatch(
			command({
				id,
				origin,
				operation: "browser_session",
				args: { action: "start", ...(provider ? { provider } : {}) },
			}),
		);
		await waitFor(() => expect(setup.submit).toHaveBeenCalledWith(id, { ok: false, error: "permission_denied" }));
	}
	expect(setup.executeBrowser).not.toHaveBeenCalled();
	dispatch(
		command({
			id: "external",
			origin,
			operation: "browser_session",
			args: { action: "start", provider: "browserskill_chrome" },
		}),
	);
	await waitFor(() => expect(setup.submit).toHaveBeenCalledWith("external", reply));
	expect(setup.executeBrowser).toHaveBeenCalledWith(setup.context, expect.objectContaining({ origin }));
	unmount();
});
