import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { accessSync, constants } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

// Only the official package beside this Node installation or an operator-specified
// absolute CLI. Never resolve a program from the task directory or its PATH.
export function codexExecutable() {
	const { platform, arch } = process;
	if (!["linux", "darwin"].includes(platform)) return;
	const cpu = { arm64: "aarch64", x64: "x86_64" }[arch];
	if (!cpu) return;
	const target = platform === "darwin" ? "apple-darwin" : "unknown-linux-musl";
	const cli =
		process.env.YONDER_CODEX_CLI ??
		path.resolve(
			path.dirname(process.execPath),
			"../lib/node_modules/@openai/codex/node_modules/@openai",
			`codex-${platform}-${arch}/vendor/${cpu}-${target}/bin/codex`,
		);
	if (!path.isAbsolute(cli)) return;
	try {
		accessSync(cli, constants.X_OK);
		return cli;
	} catch {
		return;
	}
}

// Scope reuse to one TerminalRunner. A process/write cannot close stdin, so
// keep the ordinary pipe runner when EOF is required.
export function createShellRunner(native) {
	let session;
	return (command, workdir, stdin) => {
		const cli = !stdin && codexExecutable();
		if (!cli) return native(command, workdir, stdin);
		if (!session?.live() || cli !== session.cli) session = connect(cli);
		return session.launch(command, workdir, native);
	};
}

function connect(cli) {
	// Serialize RPC admission only. A process/start returns as soon as the
	// process is spawned, and an immediate terminate cannot overtake it.
	const server = spawn(cli, ["exec-server", "--listen", "stdio", "--concurrent-requests", "1"], {
		stdio: ["pipe", "pipe", "ignore"],
	});
	const jobs = new Map();
	let nextId = 0;
	let ready = false;
	let idle;
	const live = () => !server.killed && server.stdin.writable && server.exitCode === null;
	const stop = () => server.kill("SIGKILL");
	const startup = setTimeout(stop, 5000);
	const send = (id, method, params) => server.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
	function finish(id, failed = false) {
		const job = jobs.get(id);
		if (!job) return;
		jobs.delete(id);
		clearTimeout(job.gap);
		clearTimeout(job.deadline);
		if (!jobs.size && live()) {
			idle = setTimeout(() => server.stdin.end(), 3000).unref();
			for (const handle of [server, server.stdin, server.stdout]) handle.unref();
		}
		const { child, pending } = job;
		// Replay is safe only if process/start was never sent.
		if (pending && !child.killed) {
			child.managed = false;
			const fallback = pending.native(pending.command, pending.workdir, false);
			child.pid = fallback.pid;
			child.kill = (signal) => fallback.kill(signal);
			fallback.stdout.on("data", (chunk) => child.stdout.emit("data", chunk));
			fallback.stderr.on("data", (chunk) => child.stderr.emit("data", chunk));
			fallback.once("error", (err) => child.emit("error", err));
			fallback.once("close", (code) => child.emit("close", code));
			return;
		}
		child.kill = () => {};
		if (failed) child.emit("error", new Error("exec-server did not complete the job"));
		child.emit("close", child.killed ? null : (job.exitCode ?? null));
	}
	function start(id, job) {
		const { command, workdir, env } = job.pending;
		job.pending = null;
		send(id, "process/start", {
			processId: id,
			argv: ["/bin/bash", "-lc", command],
			cwd: pathToFileURL(workdir).href,
			env,
			tty: false,
			pipeStdin: false,
		});
	}
	server.once("error", stop);
	server.stdin.on("error", stop);
	server.stdout.on("error", stop);
	server.once("close", () => {
		clearTimeout(startup);
		clearTimeout(idle);
		for (const id of jobs.keys()) finish(id, true);
	});
	createInterface({ input: server.stdout }).on("line", (line) => {
		try {
			const { id, method, result, error, params } = JSON.parse(line);
			if (id === "init") {
				if (!result?.sessionId || ready) return stop();
				clearTimeout(startup);
				ready = true;
				send(undefined, "initialized", {});
				for (const [key, job] of jobs) start(key, job);
				return;
			}
			if (error) return finish(id, true);
			const key = params?.processId;
			const job = jobs.get(key);
			if (!job) return;
			// stdout, stderr and exit are published by separate upstream tasks.
			// Deliver in assigned sequence even if a later event arrived first.
			if (params.seq <= job.seq) return;
			job.queue.set(params.seq, { method, params });
			while (job.queue.has(job.seq + 1)) {
				const event = job.queue.get(++job.seq);
				job.queue.delete(job.seq);
				if (event.method === "process/output") {
					const stream = event.params.stream === "stderr" ? job.child.stderr : job.child.stdout;
					stream.emit("data", Buffer.from(event.params.chunk, "base64"));
				}
				if (event.method === "process/exited") job.exitCode = event.params.exitCode;
				if (event.method === "process/closed") return finish(key, !Number.isInteger(job.exitCode));
			}
			if (job.queue.size) job.gap ??= setTimeout(() => finish(key, true), 3000).unref();
			else if (job.gap) {
				clearTimeout(job.gap);
				job.gap = undefined;
			}
		} catch {
			stop();
		}
	});
	send("init", "initialize", { clientName: "yonder-headless" });
	function launch(command, workdir, native) {
		clearTimeout(idle);
		for (const handle of [server, server.stdin, server.stdout]) handle.ref();
		const id = String(++nextId);
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		const job = { child, seq: 0, queue: new Map(), pending: { native, command, workdir, env: { ...process.env } } };
		jobs.set(id, job);
		child.managed = true;
		child.kill = (signal) => {
			const force = signal === "SIGKILL";
			if (job.forced || (child.killed && !force)) return;
			child.killed = true;
			if (job.pending) return finish(id);
			clearTimeout(job.deadline);
			job.forced = force;
			send(`${signal}-${id}`, "process/terminate", { processId: id, graceful: !force });
			// A terminate acknowledgement alone is not evidence of exit.
			job.deadline = setTimeout(() => (force ? finish(id, true) : child.kill("SIGKILL")), 3000).unref();
		};
		if (ready) start(id, job);
		return child;
	}
	return { cli, live, launch };
}
