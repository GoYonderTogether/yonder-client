import { execFile, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, open } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createShellRunner } from "./codex-shell.mjs";
import { EVENT_TAIL_BYTES, eventTail } from "./completions.mjs";
import { dataDir } from "./config.mjs";

const MAX_OUTPUT_BYTES = 65_536;
const HEAD_BYTES = 16_384;
const MARKER = "\n... [truncated] ...\n";
const TAIL_BYTES = MAX_OUTPUT_BYTES - HEAD_BYTES - MARKER.length;
const DEFAULT_FOREGROUND_MS = 10_000;

let cachedWinShell = null;

function resolveWindowsShell() {
	if (cachedWinShell) return cachedWinShell;
	const probe = spawnSync("pwsh.exe", ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.Major"], {
		stdio: "ignore",
		windowsHide: true,
	});
	cachedWinShell = probe.status === 0 ? "pwsh.exe" : "powershell.exe";
	return cachedWinShell;
}

// Withhold a partial character until the next read. Offsets always count file bytes,
// including malformed bytes which may decode to a larger replacement character.
function completePrefix(buf) {
	let i = buf.length - 1;
	while (i > 0 && buf.length - i < 4 && (buf[i] & 0xc0) === 0x80) i--;
	const first = buf[i];
	if (i < 0 || first < 0xc2 || first > 0xf4) return buf;
	const width = first < 0xe0 ? 2 : first < 0xf0 ? 3 : 4;
	return i + width > buf.length ? buf.subarray(0, i) : buf;
}

async function readBytes(file, offset, length) {
	const buf = Buffer.alloc(length);
	for (let pos = 0; pos < length; ) {
		const { bytesRead } = await file.read(buf, pos, length - pos, offset + pos);
		if (!bytesRead) throw new Error("Short log read");
		pos += bytesRead;
	}
	return buf;
}

// Take one length snapshot per read. A preview never loads the omitted middle of a large log.
async function readLog(job, requested) {
	const file = await open(job.logPath, "r");
	try {
		const running = job.status === "running";
		const { size } = await file.stat();
		const preview = requested === undefined;
		const offset = Math.min(size, requested ?? 0);
		const limit = preview && size > MAX_OUTPUT_BYTES ? HEAD_BYTES : MAX_OUTPUT_BYTES;
		let bytes = await readBytes(file, offset, Math.min(limit, size - offset));
		if (running || offset + bytes.length < size) bytes = completePrefix(bytes);
		if (Buffer.byteLength(bytes.toString()) > limit) bytes = completePrefix(bytes.subarray(0, Math.floor(limit / 3)));
		const next = offset + bytes.length;
		const output = bytes.toString();
		if (!preview) return { output, offset, next, truncated: next < size, running };
		if (size <= MAX_OUTPUT_BYTES) return { output, truncated: next < size, running };
		const tail = await readBytes(file, size - TAIL_BYTES, TAIL_BYTES);
		return {
			output: output + MARKER + eventTail(running ? completePrefix(tail) : tail, TAIL_BYTES),
			truncated: true,
			running,
		};
	} finally {
		await file.close();
	}
}

function spawnShell(command, workdir, useStdin) {
	if (process.platform === "win32") {
		const shell = resolveWindowsShell();
		const utf8Prefix =
			"$__u=[System.Text.UTF8Encoding]::new($false);try{[Console]::InputEncoding=$__u}catch{};try{[Console]::OutputEncoding=$__u}catch{};try{$OutputEncoding=$__u}catch{};";
		return spawn(shell, ["-NoProfile", "-NonInteractive", "-Command", `${utf8Prefix}\n${command}`], {
			cwd: workdir,
			stdio: [useStdin ? "pipe" : "ignore", "pipe", "pipe"],
			windowsHide: true,
		});
	}
	return spawn("/bin/bash", ["-lc", command], {
		cwd: workdir,
		detached: true,
		stdio: [useStdin ? "pipe" : "ignore", "pipe", "pipe"],
	});
}

// Native Unix jobs own a process group. A shell can close its pipes before its
// descendants exit, so wait for the group as well as the child's close event.
async function stopProcess(child, force) {
	if (child.managed) {
		child.kill(force ? "SIGKILL" : "SIGTERM");
		return;
	}
	if (!child.pid) return;
	if (process.platform === "win32") {
		await new Promise((resolve, reject) => {
			execFile("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 5000 }, (err) =>
				err ? reject(err) : resolve(),
			);
		});
		return;
	}
	try {
		for (const signal of force ? ["SIGKILL"] : ["SIGTERM", "SIGKILL"]) {
			process.kill(-child.pid, signal);
			const until = Date.now() + 3000;
			do {
				await delay(25);
				process.kill(-child.pid, 0);
			} while (Date.now() < until);
		}
		throw new Error("Unconfirmed process group exit");
	} catch (error) {
		if (error.code !== "ESRCH") throw error;
	}
}

async function waitForJob(job, ms) {
	let timer;
	try {
		await Promise.race([
			job.donePromise,
			new Promise((resolve) => {
				timer = setTimeout(resolve, ms);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

export class TerminalRunner {
	#jobs = new Map();
	#spawnShell = createShellRunner(spawnShell);
	#onFinished;
	#onStarting;

	constructor({ onFinished, onStarting } = {}) {
		this.#onStarting = onStarting;
		this.#onFinished = onFinished;
	}

	async run(command) {
		const args = command.args || {};
		if (command.operation === "shell") return this.#shell(args, command.revision);
		if (command.operation === "shell_job") return this.#shellJob(args);
		return { ok: false, error: "operation_failed" };
	}

	async #shell(args, revision) {
		const cmd = args.command;
		if (!cmd || typeof cmd !== "string") return { ok: false, error: "operation_failed" };
		const workdir = args.workdir ? path.resolve(args.workdir) : os.homedir();
		const jobId = `job_${randomBytes(6).toString("hex")}`;
		const jobsDir = path.join(dataDir(), "jobs");
		await mkdir(jobsDir, { recursive: true });
		const logPath = path.join(jobsDir, `${jobId}.log`);
		const notify = this.#onFinished && args.notify !== false;
		const startedAt = Date.now();
		const command = [...cmd].slice(0, 80).join("");
		if (notify) await this.#onStarting?.({ jobId, command, status: "running", startedAt }, revision);
		const logStream = createWriteStream(logPath, { flags: "wx", mode: 0o600 });
		let logFailed = false;
		logStream.on("error", () => {
			logFailed = true;
		});
		const child = this.#spawnShell(cmd, workdir, Boolean(args.stdin));
		// A process may close its pipe between the writable check and the actual write.
		child.stdin?.on("error", () => child.stdin.destroy());

		const job = {
			jobId,
			name: cmd.trim().split(/\s+/).slice(0, 6).join(" ").slice(0, 80),
			status: "running",
			startedAt,
			exitCode: null,
			logPath,
			child,
			timedOut: false,
			closed: false,
			stopping: null,
			donePromise: null,
		};
		this.#jobs.set(jobId, job);

		let hardTimer = null;
		if (typeof args.timeoutMs === "number" && args.timeoutMs > 0) {
			hardTimer = setTimeout(() => {
				job.timedOut = true;
				job.stopping ??= stopProcess(child, true).then(
					() => true,
					() => false,
				);
			}, args.timeoutMs);
		}

		// Keep the event independent of the log path and bounded even for binary output.
		let tail = Buffer.alloc(0);
		const append = (chunk) => {
			if (!logFailed) logStream.write(chunk);
			if (notify)
				tail = Buffer.concat([
					tail.subarray(Math.max(0, tail.length + chunk.length - EVENT_TAIL_BYTES)),
					chunk.subarray(-EVENT_TAIL_BYTES),
				]);
		};
		child.stdout?.on("data", append);
		child.stderr?.on("data", append);

		job.donePromise = new Promise((resolve) => {
			// Node also emits close after a spawn error. Settle only from close.
			let failed = false;
			child.once("error", () => {
				failed = true;
			});
			child.once("close", (code) => {
				job.closed = true;
				if (hardTimer) clearTimeout(hardTimer);
				logStream.end(async (error) => {
					const stopped = await job.stopping;
					job.status = failed || error || logFailed || stopped === false ? "lost" : stopped ? "killed" : "done";
					job.exitCode = job.status === "lost" ? null : code;
					if (notify) {
						this.#onFinished(
							{
								jobId,
								command,
								status: job.status,
								exitCode: job.exitCode,
								elapsedMs: Math.max(0, Date.now() - startedAt),
								outputTail: job.status === "lost" ? "" : eventTail(tail),
							},
							revision,
						);
						tail = Buffer.alloc(0);
					}
					resolve();
				});
			});
		});

		if (args.background) {
			return {
				ok: true,
				result: { kind: "shell", status: "running", output: "", truncated: false, outputPath: logPath, jobId },
			};
		}

		const waitMs = typeof args.timeoutMs === "number" ? Math.min(args.timeoutMs + 500, 60_000) : DEFAULT_FOREGROUND_MS;
		await waitForJob(job, waitMs);
		if (job.status === "lost") return { ok: false, error: "operation_failed" };
		if (job.timedOut) return { ok: false, error: "timeout" };
		const preview = await readLog(job).catch(() => null);
		if (!preview) return { ok: false, error: "output_unavailable" };
		const { output, truncated, running } = preview;
		if (running) {
			return {
				ok: true,
				result: { kind: "shell", status: "running", output, truncated, outputPath: logPath, jobId },
			};
		}
		return {
			ok: true,
			result: {
				kind: "shell",
				status: "done",
				exitCode: job.exitCode,
				output,
				truncated,
				outputPath: logPath,
			},
		};
	}

	async #shellJob(args) {
		const action = args.action;
		if (action === "list") {
			const jobs = [...this.#jobs.values()].map((j) => ({
				jobId: j.jobId,
				name: j.name,
				status: j.status,
				elapsedMs: Date.now() - j.startedAt,
				...(j.status !== "running" ? { exitCode: j.exitCode } : {}),
				logPath: j.logPath,
			}));
			return { ok: true, result: { kind: "shell_job", jobs } };
		}

		const job = this.#findJob(args.jobId);
		if (!job) return { ok: false, error: "job_not_found" };

		if (action === "status") {
			return {
				ok: true,
				result: {
					kind: "shell_job",
					running: job.status === "running",
					...(job.status !== "running" ? { exitCode: job.exitCode } : {}),
				},
			};
		}

		if (action === "wait") {
			const waitMs = Math.min(60_000, Math.max(100, args.timeoutMs || 15_000));
			await waitForJob(job, waitMs);
			return {
				ok: true,
				result: {
					kind: "shell_job",
					running: job.status === "running",
					...(job.status !== "running" ? { exitCode: job.exitCode } : {}),
				},
			};
		}

		if (action === "log") {
			const offset = Math.max(0, args.offset || 0);
			const page = await readLog(job, offset).catch(() => null);
			if (!page) return { ok: false, error: "output_unavailable" };
			return {
				ok: true,
				result: { kind: "shell_job", ...page, ...(!page.running ? { exitCode: job.exitCode } : {}) },
			};
		}

		if (action === "write") {
			if (!job.child.stdin?.writable || job.status !== "running") return { ok: false, error: "operation_failed" };
			const ok = await new Promise((resolve) => {
				const done = (err) => resolve(!err);
				if (args.eof) job.child.stdin.end(args.text || "", done);
				else if (args.text) job.child.stdin.write(args.text, done);
				else resolve(true);
			});
			if (!ok) return { ok: false, error: "operation_failed" };
			return { ok: true, result: { kind: "shell_job", running: job.status === "running" } };
		}

		if (action === "kill") {
			if (!job.closed)
				job.stopping ??= stopProcess(job.child, false).then(
					() => true,
					() => false,
				);
			await waitForJob(job, 6500);
			if (job.status === "lost" || job.status === "running") return { ok: false, error: "operation_failed" };
			return { ok: true, result: { kind: "shell_job", running: false } };
		}

		return { ok: false, error: "operation_failed" };
	}

	#findJob(prefix) {
		if (!prefix) return null;
		const exact = this.#jobs.get(prefix);
		if (exact) return exact;
		const matches = [...this.#jobs.values()].filter((j) => j.jobId.startsWith(prefix));
		return matches.length === 1 ? matches[0] : null;
	}
}
