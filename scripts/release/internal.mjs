import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { internalOrigin } from "./internal-origin.mjs";

import { internalFiles } from "./internal-verify.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const [target, flag, ...extra] = process.argv.slice(2);
if (
	!["web", "mini", "macos", "windows", "android", "ios"].includes(target) ||
	(flag !== undefined && flag !== "--plan") ||
	extra.length
) {
	throw new Error("Usage: node scripts/release/internal.mjs web|mini|macos|windows|android|ios [--plan]");
}

const origin = internalOrigin(process.env.VITE_API_BASE);
const env = {
	...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(VITE_|YONDER_|TARO_)/i.test(key))),
	NODE_ENV: "production",
	VITE_YONDER_ENVIRONMENT: "internal",
	VITE_YONDER_DEV_AUTOLOGIN: "0",
	VITE_API_BASE: origin,
};
if (target !== "web" && target !== "mini") {
	execFileSync(process.execPath, ["scripts/release/internal-native.mjs", ...process.argv.slice(2)], {
		cwd: root,
		env,
		stdio: "inherit",
	});
} else {
	build(target === "mini");
}

function build(mini) {
	const cwd = join(root, "apps", mini ? "miniprogram" : "web");
	const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
	const metadata = {
		target,
		environment: "internal",
		origin,
		version: JSON.parse(readFileSync(join(mini ? root : cwd, "package.json"), "utf8")).version,
		commit: git("rev-parse", "HEAD"),
		dirty: Boolean(git("status", "--porcelain")),
	};
	if (flag) {
		console.log(JSON.stringify(metadata));
		return;
	}
	mkdirSync(join(cwd, ".data"), { recursive: true });
	const folder = mkdtempSync(join(cwd, ".data/internal-"));
	const output = join(folder, "dist");
	const args = mini
		? ["node_modules/@tarojs/cli/bin/taro", "build", "--type", "weapp"]
		: [join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", output];
	execFileSync(process.execPath, args, {
		cwd,
		env: { ...env, YONDER_INTERNAL_DIR: basename(folder), CI: "1" },
		stdio: "inherit",
	});
	const files = internalFiles(folder, target, origin);
	writeFileSync(join(folder, "manifest.json"), JSON.stringify({ ...metadata, files }, null, 2));
	console.log(folder);
}
