import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { runFileOperation } from "./files.mjs";
import { TerminalRunner } from "./terminal.mjs";

describe("@yonder/headless file and terminal operations", () => {
	it("supports create, read, edit, grep, search, list, delete, and restore", async () => {
		const dir = await mkdtemp(path.join(os.tmpdir(), "yonder-headless-test-"));
		process.env.YONDER_HEADLESS_DATA = path.join(dir, "data");
		try {
			const file = path.join(dir, "hello.txt");
			const created = await runFileOperation({
				operation: "create",
				path: file,
				args: { content: "line1\nhello world\n" },
			});
			assert.equal(created.ok, true);
			assert.equal(created.result.kind, "create");

			const read1 = await runFileOperation({ operation: "read", path: file });
			assert.equal(read1.ok, true);
			assert.match(read1.result.content, /hello world/);

			const edited = await runFileOperation({
				operation: "edit",
				path: file,
				args: { expectedHash: read1.result.hash, oldString: "world", newString: "yonder" },
			});
			assert.equal(edited.ok, true);
			assert.equal(edited.result.replacements, 1);

			const grepped = await runFileOperation({ operation: "grep", path: dir, args: { query: "yonder" } });
			assert.equal(grepped.ok, true);
			assert.equal(grepped.result.matches.length, 1);

			const listed = await runFileOperation({ operation: "list", path: dir });
			assert.equal(listed.ok, true);
			assert.ok(listed.result.entries.some((e) => e.name === "hello.txt"));

			const del = await runFileOperation({
				operation: "delete",
				path: file,
				args: { expectedHash: edited.result.hash },
			});
			assert.equal(del.ok, true);
			assert.ok(del.result.recoveryId);

			const restored = await runFileOperation({
				operation: "restore",
				path: file,
				args: { recoveryId: del.result.recoveryId },
			});
			assert.equal(restored.ok, true);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("supports foreground shell and background shell_job lifecycle", async () => {
		const dir = await mkdtemp(path.join(os.tmpdir(), "yonder-headless-term-"));
		process.env.YONDER_HEADLESS_DATA = path.join(dir, "data");
		try {
			const runner = new TerminalRunner();
			const res = await runner.run({
				operation: "shell",
				args: { command: "echo yonder-ok", workdir: dir },
			});
			assert.equal(res.ok, true);
			assert.equal(res.result.status, "done");
			assert.equal(res.result.exitCode, 0);
			assert.match(res.result.output, /yonder-ok/);

			const bg = await runner.run({
				operation: "shell",
				args: { command: "echo bg-line && sleep 0.2", workdir: dir, background: true },
			});
			assert.equal(bg.ok, true);
			assert.equal(bg.result.status, "running");
			const jobId = bg.result.jobId;

			const waited = await runner.run({ operation: "shell_job", args: { action: "wait", jobId, timeoutMs: 5000 } });
			assert.equal(waited.ok, true);
			assert.equal(waited.result.running, false);

			const log = await runner.run({ operation: "shell_job", args: { action: "log", jobId, offset: 0 } });
			assert.equal(log.ok, true);
			assert.match(log.result.output, /bg-line/);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

describe("headless capability consent", () => {
	it("login without a choice leaves the existing config untouched", async () => {
		const { execFileSync } = await import("node:child_process");
		const { writeFile, readFile } = await import("node:fs/promises");
		const { fileURLToPath } = await import("node:url");
		const dir = await mkdtemp(path.join(os.tmpdir(), "headless-login-"));
		try {
			const config = path.join(dir, "config.json");
			await writeFile(config, "{}");
			const output = execFileSync(
				process.execPath,
				[fileURLToPath(new URL("./cli.mjs", import.meta.url)), "login", "--server", "http://127.0.0.1:1"],
				{ env: { YONDER_HEADLESS_CONFIG: config }, encoding: "utf8", timeout: 4000 },
			);
			assert.match(output, /--file-tools（文件修改）/);
			assert.equal(await readFile(config, "utf8"), "{}");
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("flags are independent and old configs are bounded by the same live grant and revision", async () => {
		const { loginCapabilities, allowedCommand } = await import("./permissions.mjs");
		assert.equal(loginCapabilities({}), null);
		assert.equal(loginCapabilities({ terminal: "false" }), null);
		const terminal = loginCapabilities({ terminal: true });
		const files = loginCapabilities({ "file-tools": true });
		assert.deepEqual(terminal, { fileTools: false, terminal: true, desktop: false, browser: false });
		assert.deepEqual(files, { ...terminal, fileTools: true, terminal: false });
		const both = loginCapabilities({ "file-tools": true, terminal: true });
		const old = { connectionId: "a", deviceId: "d", revision: 3 };
		const grant = {
			id: "a",
			deviceId: "d",
			revision: 3,
			scope: "device",
			connectorId: "computer-control",
			capabilities: both,
			currentDevice: true,
		};
		const command = {
			...grant,
			connectionId: "a",
			operation: "shell",
			expiresAt: new Date(Date.now() + 60000).toISOString(),
		};
		assert.equal(allowedCommand(old, command, [grant]), true);
		assert.equal(allowedCommand(old, command, []), false);
		assert.equal(allowedCommand(old, command, [{ ...grant, capabilities: files }]), false);
		assert.equal(allowedCommand({ ...old, capabilities: files }, command, [grant]), false);
		assert.equal(allowedCommand({ ...old, capabilities: terminal }, { ...command, operation: "read" }, [grant]), false);
		for (const operation of ["create", "edit", "delete", "restore"]) {
			assert.equal(allowedCommand({ ...old, capabilities: files }, { ...command, operation }, [grant]), true);
		}
		for (const operation of ["list", "read", "grep", "search", "index"]) {
			for (const config of [old, { ...old, capabilities: files }, { ...old, capabilities: both }]) {
				assert.equal(allowedCommand(config, { ...command, operation }, [grant]), false, operation);
			}
		}
		for (const change of [
			{ connectionId: "other" },
			{ deviceId: "x" },
			{ revision: 1 },
			{ expiresAt: "invalid" },
			{ operation: "unknown" },
			{ capabilities: files },
		]) {
			assert.equal(allowedCommand(old, { ...command, ...change }, [grant]), false);
		}
		for (const change of [{ currentDevice: false }, { deviceId: "x" }, { revision: 2 }, { scope: "folder" }]) {
			assert.equal(allowedCommand(old, command, [{ ...grant, ...change }]), false);
		}
	});
});
