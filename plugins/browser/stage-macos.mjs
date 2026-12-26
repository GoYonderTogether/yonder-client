// Optional Tauri bundle overlay. Stage before signing the desktop app.
// Pass the matching archive from https://github.com/Tencent/BrowserSkill/releases/tag/cli-v0.7.1
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const hashes = new Map([
	["aarch64-apple-darwin", "5b5a8232db2f60f32a19fee5c06d744869ee2ec336c77bb028ce4e14335b3fe2"],
	["x86_64-apple-darwin", "be3a72a407d47af1eeaa1d8168ada10fba514ee1ddedc267ac0bd6fcb07b74b4"],
]);
const fallback = new Map([
	["aarch64-apple-darwin", "6d96af1f7af99b008fcc54a49ce2e53ea4d353502eadcedd64272789d568ac07"],
	["x86_64-apple-darwin", "a658edeb8a2869af66757aa550d6acab9929c2c6ac517999d6b65e516cb4646e"],
]);
const [target, archive, destination, previousArchive] = process.argv.slice(2);
assert.ok(hashes.has(target), "Choose a supported macOS target");
const bytes = readFileSync(archive);
assert.equal(createHash("sha256").update(bytes).digest("hex"), hashes.get(target), "Unexpected BrowserSkill release");
const previous = previousArchive ? readFileSync(previousArchive) : undefined;
if (previous)
	assert.equal(
		createHash("sha256").update(previous).digest("hex"),
		fallback.get(target),
		"Unexpected BrowserSkill fallback",
	);
const out = resolve(destination);
mkdirSync(out, { mode: 0o700 });
const binary = join(out, "bsk");
const license = join(out, "BrowserSkill-LICENSE.txt");
function extract(binary, bytes) {
	writeFileSync(binary, execFileSync("tar", ["-xzOf", "-", "bsk"], { input: bytes, maxBuffer: 64 * 1024 * 1024 }), {
		mode: 0o755,
	});
}
extract(binary, bytes);
writeFileSync(license, readFileSync(new URL("./BrowserSkill-LICENSE.txt", import.meta.url)));
const bundle = { resources: { [binary]: "browser/bsk", [license]: "browser/BrowserSkill-LICENSE.txt" } };
if (previous) {
	const path = join(out, "bsk-previous");
	extract(path, previous);
	bundle.resources[path] = "browser/bsk-previous";
}
writeFileSync(join(out, "tauri.browser.conf.json"), JSON.stringify({ bundle }, null, 2));
