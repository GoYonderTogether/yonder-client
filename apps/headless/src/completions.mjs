import { createHash } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { configPath, DEFAULT_SERVER_URL, dataDir } from "./config.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const directory = () => join(dataDir(), "receipts", hash(configPath()));
const binding = (config) =>
	hash(JSON.stringify([config.serverUrl || DEFAULT_SERVER_URL, config.deviceId, config.connectionId]));
export const EVENT_TAIL_BYTES = 16_384;

export function eventTail(tail, limit = EVENT_TAIL_BYTES) {
	// Invalid input can grow when decoded. Stay on UTF-8 boundaries after replacement.
	let cut = 0;
	while ((tail[cut] & 0xc0) === 0x80) cut++;
	const bytes = Buffer.from(tail.toString("utf8", cut).replaceAll("\0", ""));
	let start = Math.max(0, bytes.length - limit);
	while ((bytes[start] & 0xc0) === 0x80) start++;
	return bytes.toString("utf8", start);
}

// The original log is the only copy of the output. Never send a modified or replaced tail.
export async function saveCompletion(config, { outputTail, ...report }, revision) {
	const dir = directory();
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const file = join(dir, report.jobId);
	const data = {
		binding: binding(config),
		revision,
		report,
		...(report.status === "running" ? { pid: process.pid } : { digest: hash(outputTail) }),
	};
	await writeFile(`${file}.tmp`, JSON.stringify(data), { flag: "wx", mode: 0o600 });
	await rename(`${file}.tmp`, file);
}

async function readTail(id) {
	const log = await open(join(dataDir(), "jobs", `${id}.log`), "r");
	try {
		const { size } = await log.stat();
		const bytes = Buffer.alloc(Math.min(size, EVENT_TAIL_BYTES));
		await log.read(bytes, 0, bytes.length, size - bytes.length);
		return eventTail(bytes);
	} finally {
		await log.close();
	}
}

export async function flushCompletions(config, deliver, log) {
	const dir = directory();
	const ids = await readdir(dir).catch((error) => {
		if (error.code === "ENOENT") return [];
		throw error;
	});
	for (const id of ids) {
		if (!/^job_[a-f0-9]{12}$/.test(id)) continue;
		const file = join(dir, id);
		try {
			const entry = JSON.parse(await readFile(file, "utf8"));
			if (entry.binding !== binding(config) || entry.report.jobId !== id || entry.revision !== (config.revision ?? 1)) {
				await rm(file, { force: true });
				continue;
			}
			let outputTail;
			if (entry.report.status === "running") {
				try {
					process.kill(entry.pid, 0);
					continue;
				} catch (error) {
					if (error.code !== "ESRCH") continue;
				}
			} else {
				const tail = await readTail(id).catch((error) => {
					if (error.code !== "ENOENT") throw error;
				});
				if (tail !== undefined && hash(tail) === entry.digest) outputTail = tail;
			}
			// Without the original supervisor or verified log, release the wait without asserting success.
			const report =
				outputTail === undefined
					? {
							jobId: id,
							command: entry.report.command,
							status: "lost",
							outputTail: "",
							elapsedMs: entry.report.elapsedMs ?? Math.max(0, Date.now() - entry.report.startedAt),
						}
					: { ...entry.report, outputTail };
			if (await deliver({ ...report, revision: entry.revision })) await rm(file, { force: true });
		} catch (_error) {
			log("[yonder-headless] completion unavailable");
		}
	}
}
