// @vitest-environment jsdom
import { act, render, waitFor } from "@testing-library/react";
import type { ConnectorCommand } from "@yonder/protocol";
import { afterEach, expect, test } from "vitest";
import { suspendComputerAccess } from "./computer-access.ts";
import { setup } from "./local-files-runtime.mock.ts";

import { LocalFilesRuntime } from "./local-files-runtime.tsx";

afterEach(() => {
	setup.submit.mockClear();
	setup.realtime.send.mockClear();
	setup.invoke.mockReset();
	setup.executeShell.mockReset();
	setup.cancelShell.mockClear();
	setup.beginTrayWork.mockClear();
	setup.query.getQueryData.mockReset();
	setup.conversations.mockReset();
	setup.account.current = setup.context;
	setup.resetConnections();
	setup.status("open");
});

const shell = {
	id: "con_shell",
	deviceId: "dev_a",
	revision: 3,
	connectorId: "computer-control",
	scope: "device",
	capabilities: { fileTools: false, terminal: true, desktop: false, browser: false },
} as const;

function command(overrides: Partial<ConnectorCommand> = {}): ConnectorCommand {
	return {
		id: "cmd_shell",
		connectionId: shell.id,
		deviceId: shell.deviceId,
		connectorId: shell.connectorId,
		scope: shell.scope,
		capabilities: shell.capabilities,
		revision: shell.revision,
		operation: "shell",
		path: "",
		args: { command: "printf hi" },
		expiresAt: new Date(Date.now() + 15000).toISOString(),
		...overrides,
	};
}

function dispatch(value: ConnectorCommand) {
	return act(() =>
		setup.event({ type: "connector.command", eventId: value.id, at: new Date().toISOString(), command: value }),
	);
}

test("a shell command goes to the native runner and its result goes back unchanged", async () => {
	setup.connections.set([shell]);
	setup.invoke.mockImplementation(async (name: string) =>
		name === "local_files_ready" ? [{ id: shell.id, revision: shell.revision }] : undefined,
	);
	setup.executeShell.mockResolvedValue({
		ok: true,
		result: {
			kind: "shell",
			status: "done",
			exitCode: 0,
			output: "hi",
			truncated: false,
			outputPath: "/tmp/output.log",
		},
	});
	const { unmount } = render(<LocalFilesRuntime />);
	await waitFor(() => expect(setup.realtime.send).toHaveBeenCalled());
	dispatch(command());
	await waitFor(() => expect(setup.submit).toHaveBeenCalledOnce());
	const [id, result] = setup.submit.mock.calls[0] as unknown as [string, { ok: boolean }];
	expect(id).toBe("cmd_shell");
	expect(result).toMatchObject({ ok: true, result: { kind: "shell", status: "done", exitCode: 0 } });
	// The native call carries the command as the server dispatched it, with the expiry as a number.
	const [context, sent] = setup.executeShell.mock.calls[0] as [unknown, { operation: string; expiresAtMs: number }];
	expect(context).toEqual(setup.context);
	expect(sent.operation).toBe("shell");
	expect(typeof sent.expiresAtMs).toBe("number");
	expect(setup.invoke).not.toHaveBeenCalledWith("local_files_execute", expect.anything());
	unmount();
});

test("a shell command on a grant without terminal is refused before the device is asked", async () => {
	setup.connections.set([
		{
			...shell,
			id: "con_write",
			capabilities: { fileTools: true, terminal: false, desktop: false, browser: false },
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
			capabilities: { fileTools: true, terminal: false, desktop: false, browser: false },
			revision: 4,
		}),
	);
	await waitFor(() =>
		expect(setup.submit).toHaveBeenCalledWith("cmd_shell", { ok: false, error: "permission_denied" }),
	);
	expect(setup.executeShell).not.toHaveBeenCalled();
	unmount();
});

test("a finished job is forwarded on the account socket as shell.job.finished", async () => {
	setup.invoke.mockImplementation(async (name: string) =>
		name === "local_files_ready" ? [{ id: shell.id, revision: shell.revision }] : undefined,
	);
	const { unmount } = render(<LocalFilesRuntime />);
	await waitFor(() => expect(setup.realtime.send).toHaveBeenCalled());
	const job = {
		connectionId: shell.id,
		jobId: "job-1",
		command: "npm test",
		status: "done" as const,
		exitCode: 0,
		elapsedMs: 1200,
		outputTail: "ok",
	};
	act(() => setup.shellFinished?.(job));
	expect(setup.realtime.send).toHaveBeenCalledWith({ type: "shell.job.finished", ...job });
	unmount();
});

test("stopping the round kills the tree the command left running", async () => {
	setup.connections.set([shell]);
	setup.invoke.mockImplementation(async (name: string) =>
		name === "local_files_ready" ? [{ id: shell.id, revision: shell.revision }] : undefined,
	);
	setup.executeShell.mockImplementation(() => new Promise(() => {}));
	const { unmount } = render(<LocalFilesRuntime />);
	await waitFor(() => expect(setup.realtime.send).toHaveBeenCalled());
	dispatch(command());
	await waitFor(() => expect(setup.executeShell).toHaveBeenCalledOnce());
	act(() =>
		setup.event({
			type: "connector.command.cancelled",
			eventId: "evt_cancel",
			at: new Date().toISOString(),
			commandId: "cmd_shell",
		}),
	);
	expect(setup.cancelShell).toHaveBeenCalledWith("cmd_shell");
	expect(setup.invoke).not.toHaveBeenCalledWith("local_files_cancel", expect.anything());
	unmount();
});

test("the terminal errors the runner reports reach the server as themselves", async () => {
	setup.connections.set([shell]);
	setup.invoke.mockImplementation(async (name: string) =>
		name === "local_files_ready" ? [{ id: shell.id, revision: shell.revision }] : undefined,
	);
	setup.executeShell.mockRejectedValue(new Error("job_lost"));
	const { unmount } = render(<LocalFilesRuntime />);
	await waitFor(() => expect(setup.realtime.send).toHaveBeenCalled());
	dispatch(command({ operation: "shell_job", args: { action: "status", jobId: "job-1" } }));
	await waitFor(() => expect(setup.submit).toHaveBeenCalledWith("cmd_shell", { ok: false, error: "job_lost" }));
	unmount();
});

test("a freshly written file-only grant never enables the terminal", async () => {
	const { unmount } = render(<LocalFilesRuntime />);
	setup.invoke.mockImplementation(async (name: string) =>
		name === "local_files_ready" ? [{ id: shell.id, revision: shell.revision }] : undefined,
	);
	const capabilities = { ...shell.capabilities, fileTools: true, terminal: false };
	await act(async () =>
		setup.event({
			type: "connector.grant.request",
			eventId: "evt",
			at: new Date().toISOString(),
			requestId: "req",
			dispatchSeq: 1,
			grants: [
				{
					connectionId: shell.id,
					connectorId: shell.connectorId,
					scope: shell.scope,
					revision: shell.revision,
					capabilities,
				},
			],
		}),
	);
	await waitFor(() =>
		expect(setup.invoke).toHaveBeenCalledWith(
			"local_files_authorize",
			expect.objectContaining({ config: expect.objectContaining({ capabilities }) }),
		),
	);
	dispatch(command());
	await waitFor(() =>
		expect(setup.submit).toHaveBeenCalledWith("cmd_shell", { ok: false, error: "permission_denied" }),
	);
	expect(setup.executeShell).not.toHaveBeenCalled();
	unmount();
});

test("a pending switch blocks just that capability, scoped to this device session until the last hold ends", async () => {
	setup.connections.set([shell]);
	setup.executeShell.mockResolvedValue({ ok: true, result: { kind: "shell", status: "done" } });
	const { unmount } = render(<LocalFilesRuntime />);
	await waitFor(() => expect(setup.realtime.send).toHaveBeenCalled());
	const siblings = [
		suspendComputerAccess(setup.context, "fileTools"),
		suspendComputerAccess(setup.context, "browser"),
		suspendComputerAccess(setup.context, "desktop"),
		suspendComputerAccess({ ...setup.context, sessionId: "other" }, "terminal"),
	];
	const first = suspendComputerAccess(setup.context, "terminal");
	const second = suspendComputerAccess(setup.context, "terminal");
	try {
		first();
		first();
		dispatch(command());
		await waitFor(() =>
			expect(setup.submit).toHaveBeenCalledWith("cmd_shell", { ok: false, error: "permission_denied" }),
		);
		expect(setup.executeShell).not.toHaveBeenCalled();
		second();
		dispatch(command({ id: "new" }));
		await waitFor(() => expect(setup.executeShell).toHaveBeenCalledOnce());
	} finally {
		for (const release of [...siblings, first, second]) release();
		unmount();
	}
});

test("a settings receipt makes the new sibling revision usable before refetch, never a stale command", async () => {
	setup.connections.set([shell]);
	setup.executeShell.mockResolvedValue({ ok: true, result: { kind: "shell", status: "done" } });
	const { unmount } = render(<LocalFilesRuntime />);
	await waitFor(() => expect(setup.realtime.send).toHaveBeenCalled());
	const grant = {
		...shell,
		connectionId: shell.id,
		revision: 4,
		capabilities: { ...shell.capabilities, desktop: true },
	};
	setup.invoke.mockClear();
	act(() => setup.saved({ context: { ...setup.context, ownerId: "other" }, grant }));
	expect(setup.invoke).not.toHaveBeenCalled();
	act(() => setup.saved({ context: setup.context, grant }));
	await waitFor(() =>
		expect(setup.invoke).toHaveBeenCalledWith("local_files_ready", {
			context: setup.context,
			connections: [{ id: shell.id, revision: 4 }],
		}),
	);
	dispatch(command());
	await waitFor(() =>
		expect(setup.submit).toHaveBeenCalledWith("cmd_shell", { ok: false, error: "permission_denied" }),
	);
	dispatch(command({ id: "new", revision: 4, capabilities: grant.capabilities }));
	await waitFor(() => expect(setup.executeShell).toHaveBeenCalledOnce());
	act(() => setup.connections.set([]));
	dispatch(command({ id: "removed", revision: 4, capabilities: grant.capabilities }));
	await waitFor(() => expect(setup.submit).toHaveBeenCalledWith("removed", { ok: false, error: "permission_denied" }));
	expect(setup.executeShell).toHaveBeenCalledOnce();
	unmount();
});

test.each([
	["fileTools", "read"],
	["terminal", "shell"],
	["desktop", "desktop_windows"],
	["browser", "browser_status"],
] as const)(
	"turning off %s while its first grant is still being created blocks dispatch",
	async (capability, operation) => {
		const file = capability === "fileTools";
		const grant = {
			...shell,
			connectorId: file ? ("local-files" as const) : ("computer-control" as const),
			capabilities: { fileTools: false, terminal: true, desktop: true, browser: true },
		};
		if (file) grant.capabilities = { fileTools: false, terminal: false, desktop: false, browser: false };
		setup.connections.set([grant]);
		const release = suspendComputerAccess(setup.context, capability);
		const { unmount } = render(<LocalFilesRuntime />);
		try {
			await waitFor(() => expect(setup.realtime.send).toHaveBeenCalled());
			setup.executeBrowser.mockClear();
			setup.executeDesktop.mockClear();
			dispatch(
				command({
					operation,
					connectorId: grant.connectorId,
					capabilities: grant.capabilities,
					origin: { conversationId: "chat_a", botId: "bot_a" },
				}),
			);
			await waitFor(() =>
				expect(setup.submit).toHaveBeenCalledWith("cmd_shell", { ok: false, error: "permission_denied" }),
			);
			expect(setup.invoke).not.toHaveBeenCalledWith("local_files_execute", expect.anything());
			expect(setup.executeBrowser).not.toHaveBeenCalled();
			expect(setup.executeDesktop).not.toHaveBeenCalled();
			expect(setup.executeShell).not.toHaveBeenCalled();
		} finally {
			release();
			unmount();
		}
	},
);

test("pausing device file access leaves explicitly selected folders alone", async () => {
	const folder = {
		...shell,
		connectorId: "local-files" as const,
		scope: "folder" as const,
		capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
	};
	setup.connections.set([folder]);
	setup.invoke.mockImplementation(async (name: string) => {
		if (name === "local_files_ready") return [{ id: folder.id, revision: folder.revision }];
		if (name === "local_files_execute") return { ok: true, result: { kind: "read", content: "test" } };
	});
	const release = suspendComputerAccess(setup.context, "fileTools");
	const { unmount } = render(<LocalFilesRuntime />);
	try {
		await waitFor(() => expect(setup.realtime.send).toHaveBeenCalled());
		dispatch(
			command({
				operation: "read",
				path: "folder.txt",
				scope: folder.scope,
				connectorId: folder.connectorId,
				capabilities: folder.capabilities,
			}),
		);
		await waitFor(() => expect(setup.submit).toHaveBeenCalledWith("cmd_shell", expect.objectContaining({ ok: true })));
		expect(setup.invoke).toHaveBeenCalledWith("local_files_execute", expect.anything());
	} finally {
		release();
		unmount();
	}
});
