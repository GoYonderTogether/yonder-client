import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { internalProductName } from "./internal-native.mjs";
import { internalOrigin } from "./internal-origin.mjs";
import { verify } from "./internal-verify.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const apps = { web: "web", mini: "miniprogram", macos: "desktop", windows: "desktop" };
function head() {
	const git = (...args) =>
		execFileSync("git", args, { cwd: root, encoding: "utf8", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } }).trim();
	if (git("branch", "--show-current") !== "main" || git("status", "--porcelain", "--untracked-files=all")) return null;
	return git("rev-parse", "HEAD");
}

function compile(target, origin, commit) {
	const log = execFileSync(process.execPath, ["scripts/release/internal.mjs", target], {
		cwd: root,
		encoding: "utf8",
		maxBuffer: 32 * 1024 * 1024,
		stdio: ["ignore", "pipe", "inherit"],
		env: { ...process.env, VITE_API_BASE: origin, npm_config_offline: "true", CARGO_NET_OFFLINE: "true", CI: "1" },
	});
	const folder = log.trim().split(/\r?\n/).at(-1);
	if (
		dirname(folder) !== join(root, "apps", apps[target], ".data") ||
		!/^internal-[a-zA-Z0-9]+$/.test(basename(folder)) ||
		!lstatSync(folder).isDirectory()
	)
		throw new Error("Invalid internal output");
	if (target === "web" || target === "mini") {
		verify(folder, target, origin);
		const receipt = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
		if (receipt.commit !== commit || receipt.dirty) throw new Error("Mismatched build receipt");
	} else {
		const name = target === "macos" ? `${internalProductName}.app` : "yonder-internal.exe";
		const item = lstatSync(join(folder, name));
		if (!(target === "macos" ? item.isDirectory() : item.isFile())) throw new Error("Missing desktop bundle");
	}
	return folder;
}

export function tick(
	target,
	value,
	{ base = join(root, ".data/internal-watch"), snapshot = head, build = compile } = {},
) {
	if (!Object.hasOwn(apps, target)) throw new Error("Unsupported watch target");
	const origin = internalOrigin(value);
	const scope = createHash("sha256").update(origin).digest("hex").slice(0, 16);
	const dir = join(base, target, scope);
	mkdirSync(dir, { recursive: true });
	const lock = join(base, "building");
	try {
		mkdirSync(lock);
	} catch (error) {
		if (error.code === "EEXIST") return "busy";
		throw error;
	}
	try {
		const commit = snapshot();
		if (!commit) return "waiting for clean main";
		const file = join(dir, "latest.json");
		const previous = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).latest : null;
		if (previous && (previous.origin !== origin || previous.target !== target || previous.environment !== "internal"))
			throw new Error("Unexpected previous environment");
		if (previous?.commit === commit && existsSync(previous.folder)) return "unchanged";
		const folder = build(target, origin, commit);
		if (snapshot() !== commit) throw new Error("Source changed during internal build");
		const latest = { environment: "internal", target, origin, commit, folder };
		const tmp = join(dir, randomUUID());
		writeFileSync(tmp, JSON.stringify({ latest, previous }, null, 2), { flag: "wx" });
		renameSync(tmp, file);
		return file;
	} finally {
		rmdirSync(lock);
	}
}
if (import.meta.main) {
	const [target, flag, ...rest] = process.argv.slice(2);
	if (!Object.hasOwn(apps, target) || rest.length || (flag !== undefined && flag !== "--once"))
		throw new Error("Usage: internal-watch.mjs web|mini|macos|windows [--once]");
	const origin = internalOrigin(process.env.VITE_API_BASE);
	let last;
	do {
		try {
			const status = tick(target, origin);
			if (last !== status) console.log(status);
			last = status;
			if (flag && (status === "busy" || status === "waiting for clean main")) process.exitCode = 1;
		} catch (error) {
			if (flag) throw error;
			console.error("Internal build failed. Latest unchanged.", error.code ?? error.status ?? "invalid output");
		}
		if (!flag) await sleep(30000);
	} while (!flag);
}
