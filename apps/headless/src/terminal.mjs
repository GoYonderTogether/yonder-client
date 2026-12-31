import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, open, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createShellRunner } from "./codex-shell.mjs";
import { EVENT_TAIL_BYTES, eventTail } from "./completions.mjs";
import { dataDir } from "./config.mjs";

const MAX_OUTPUT_BYTES = 65_536;
const HEAD_BYTES = 16_384;
const TAIL_BYTES = 49_152;
const DEFAULT_FOREGROUND_MS = 10_000;

function clipOutput(buf) {
	if (buf.length <= MAX_OUTPUT_BYTES) return { output: buf.toString("utf8"), truncated: false };
	const head = buf.subarray(0, HEAD_BYTES).toString("utf8");
	const tail = buf.subarray(buf.length - TAIL_BYTES).toString("utf8");
	return { output: `${head}\n... [truncated] ...\n${tail}`, truncated: true };
}

function spawnShell(command, workdir, useStdin) {
	if (process.platform === "win32") {
		return spawn("powershell.exe", ["-NoProfile", "-Command", command], {
			cwd: workdir,
			stdio: [useStdin ? "pipe" : "ignore", "pipe", "pipe"],
			windowsHide: true,
		});
	}
	return spawn("/bin/bash", ["-lc", command], {
		cwd: workdir,
		stdio: [useStdin ? "pipe" : "ignore", "pipe", "pipe"],
	});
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

		const job = {
			jobId,
			name: cmd.trim().split(/\s+/).slice(0, 6).join(" ").slice(0, 80),
			status: "running",
			startedAt,
			exitCode: null,
			logPath,
			child,
			timedOut: false,
			donePromise: null,
		};
		this.#jobs.set(jobId, job);

		let hardTimer = null;
		if (typeof args.timeoutMs === "number" && args.timeoutMs > 0) {
			hardTimer = setTimeout(() => {
				job.timedOut = true;
				child.kill("SIGKILL");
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
				if (hardTimer) clearTimeout(hardTimer);
				logStream.end((error) => {
					if (job.status === "running")
						job.status = failed || error || logFailed ? "lost" : job.timedOut || child.killed ? "killed" : "done";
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
		await Promise.race([job.donePromise, new Promise((r) => setTimeout(r, waitMs))]);
		const buf = await readFile(logPath).catch(() => Buffer.alloc(0));
		const { output, truncated } = clipOutput(buf);

		if (job.status === "lost") return { ok: false, error: "operation_failed" };
		if (job.timedOut) return { ok: false, error: "timeout" };
		if (job.status === "running") {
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
			await Promise.race([job.donePromise, new Promise((r) => setTimeout(r, waitMs))]);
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
			const fh = await open(job.logPath, "r").catch(() => null);
			if (!fh) return { ok: false, error: "output_unavailable" };
			try {
				const st = await fh.stat();
				const len = Math.min(MAX_OUTPUT_BYTES, Math.max(0, st.size - offset));
				const buf = Buffer.alloc(len);
				if (len > 0) await fh.read(buf, 0, len, offset);
				return {
					ok: true,
					result: {
						kind: "shell_job",
						output: buf.toString("utf8"),
						offset,
						next: offset + len,
						truncated: offset + len < st.size,
						running: job.status === "running",
						...(job.status !== "running" ? { exitCode: job.exitCode } : {}),
					},
				};
			} finally {
				await fh.close();
			}
		}

		if (action === "write") {
			if (!job.child.stdin || job.status !== "running") return { ok: false, error: "operation_failed" };
			if (args.text) job.child.stdin.write(args.text);
			if (args.eof) job.child.stdin.end();
			return { ok: true, result: { kind: "shell_job", running: job.status === "running" } };
		}

		if (action === "kill" && job.child.managed) {
			job.child.kill("SIGTERM");
			await job.donePromise;
			if (job.status === "lost") return { ok: false, error: "operation_failed" };
			return { ok: true, result: { kind: "shell_job", running: false } };
		}

		if (action === "kill") {
			job.status = "killed";
			job.child.kill("SIGTERM");
			setTimeout(() => {
				try {
					job.child.kill("SIGKILL");
				} catch {}
			}, 3000).unref();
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
