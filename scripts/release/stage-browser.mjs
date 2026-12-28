// Resources must be signed before Tauri seals and notarizes the application.
import assert from "node:assert/strict";
import { execFileSync as run } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [target, destination, cache] = process.argv.slice(2);
const out = resolve(destination);
const windows = target === "x86_64-pc-windows-msvc";
assert.ok(windows || ["aarch64-apple-darwin", "x86_64-apple-darwin"].includes(target));
const plugin = fileURLToPath(new URL("../../plugins/browser/", import.meta.url));
function archive(version) {
	const name = `bsk-v${version}-${target}${windows ? ".zip" : ".tar.gz"}`;
	if (cache) return join(cache, name);
	const file = `${out}-${name}`;
	try {
		run(
			process.platform === "win32" ? "curl.exe" : "curl",
			[
				"--fail",
				"--silent",
				"--show-error",
				"--location",
				"--retry",
				"3",
				"--max-time",
				"120",
				"--output",
				file,
				`https://github.com/Tencent/BrowserSkill/releases/download/cli-v${version}/${name}`,
			],
			{ stdio: "inherit" },
		);
	} catch (error) {
		if (process.env.GITHUB_WORKFLOW && process.env.BROWSER_OPTIONAL === "true") {
			console.warn("::warning::BrowserSkill download unavailable, skipping CI helper test");
			mkdirSync(out);
			writeFileSync(join(out, "tauri.browser.conf.json"), "{}");
			process.exit(0);
		}
		throw error;
	}
	return file;
}
const current = archive("0.7.1");
if (windows) {
	const zip = readFileSync(current);
	assert.equal(
		createHash("sha256").update(zip).digest("hex"),
		"d03b674b8051bf9fb20419030600d53dbf1efa46ea4bdbf2291e44b6c53ec7a2",
	);
	mkdirSync(out);
	const exe = join(out, "bsk.exe");
	// Windows bsdtar needs a seekable ZIP to read the central directory.
	const tar = process.platform === "win32" ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
	run(tar, ["-xf", resolve(current), "-C", out, "bsk.exe"], { stdio: "inherit" });
	assert.equal(
		createHash("sha256").update(readFileSync(exe)).digest("hex"),
		"6db3d3853fda1bd6520ebb81e04655d66e6964a96be49dc10116c7decc4e720e",
	);
	const {
		TAURI_WINDOWS_SIGNTOOL_PATH: tool,
		SIGNING_THUMBPRINT: thumbprint,
		WINDOWS_SIGNING_TIMESTAMP_URL: timestamp,
	} = process.env;
	if (thumbprint) {
		assert.ok(tool && timestamp);
		run(tool, ["sign", "/sha1", thumbprint, "/fd", "SHA256", "/tr", timestamp, "/td", "SHA256", exe], {
			stdio: "inherit",
		});
		run(tool, ["verify", "/pa", exe], { stdio: "inherit" });
	}
	const license = join(out, "BrowserSkill-LICENSE.txt");
	copyFileSync(join(plugin, "BrowserSkill-LICENSE.txt"), license);
	writeFileSync(
		join(out, "tauri.browser.conf.json"),
		JSON.stringify({
			bundle: { resources: { [exe]: "browser-skill/bsk.exe", [license]: "browser-skill/BrowserSkill-LICENSE.txt" } },
		}),
	);
} else {
	run(process.execPath, [join(plugin, "stage-macos.mjs"), target, current, out, archive("0.7.0")], {
		stdio: "inherit",
	});
	const identity = process.env.APPLE_SIGNING_IDENTITY || "-";
	for (const name of ["bsk", "bsk-previous"]) {
		const file = join(out, name);
		run(
			"codesign",
			["--force", "--options", "runtime", "--sign", identity, ...(identity === "-" ? [] : ["--timestamp"]), file],
			{ stdio: "inherit" },
		);
		run("codesign", ["--verify", "--strict", file], { stdio: "inherit" });
	}
}
