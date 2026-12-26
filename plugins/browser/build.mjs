// Local integration build. Input: the unmodified cli-v0.7.1 source archive from
// https://codeload.github.com/Tencent/BrowserSkill/tar.gz/refs/tags/cli-v0.7.1

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const archive = resolve(process.argv[2]);
const cwd = resolve(process.argv[3]);
const hash = createHash("sha256").update(readFileSync(archive)).digest("hex");
assert.equal(hash, "4200dea0ec1ac6f1dcbd0f84711f85f34972a96043e1d6709bfcc016fb9fbfe3");
mkdirSync(cwd, { mode: 0o700 });
const run = (command, ...args) => execFileSync(command, args, { cwd, stdio: "inherit" });
run("tar", "xzf", archive, "--strip-components=1");
run("patch", "-p1", "-i", import.meta.dirname + "/extension.patch");
for (const locale of readdirSync(cwd + "/packages/i18n/src/locales")) {
	const path = cwd + "/packages/i18n/src/locales/" + locale + "/extension.json";
	const strings = readFileSync(path, "utf8");
	writeFileSync(path, strings.replaceAll("BrowserSkill", "Yonder"));
}
const app = cwd + "/apps/extension";
copyFileSync(new URL("../../apps/desktop/src-tauri/icons/128x128.png", import.meta.url), app + "/assets/logo.png");
run("pnpm", "--filter", "@browser-skill/extension...", "install", "--frozen-lockfile", "--ignore-scripts");
run("pnpm", "ext:build");
run("pnpm", "--filter", "@browser-skill/extension", "compile");
const out = app + "/dist/chrome-mv3";
const path = out + "/manifest.json";
const manifest = JSON.parse(readFileSync(path, "utf8"));
assert.equal(manifest.version, "0.7.1");
assert.equal(manifest.manifest_version, 3);
assert.ok(!manifest.key && !manifest.update_url);
manifest.name = manifest.action.default_title = "Yonder";
manifest.description = "Connect this browser to Yonder on this computer.";
manifest.permissions.push("nativeMessaging");
writeFileSync(path, JSON.stringify(manifest, null, 2));
copyFileSync(cwd + "/LICENSE", out + "/BrowserSkill-LICENSE.txt");
execFileSync("zip", ["-qr", cwd + "/yonder-browser-unsigned.zip", "."], { cwd: out });
