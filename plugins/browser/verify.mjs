// Local integration check. Only use a verified copy of the upstream 0.7.1 CLI.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const temp = mkdtempSync("/tmp/yb-");
const host = join(temp, "MacOS/Yonder");
const binary = join(temp, "Resources/browser/bsk");
const home = join(temp, ".yonder/browser/aaaaaaaa", "c".repeat(32));
const env = { ...process.env, HOME: temp, BSK_HOME: home, BSK_AUTO_START: "0", BSK_AUTO_UPDATE: "off" };
const origin = `chrome-extension://${"a".repeat(32)}/`;
const options = { env, timeout: 6000, stdio: ["pipe", "pipe", "ignore"] };
function message(sender, action) {
	const data = Buffer.from(JSON.stringify({ action }));
	const size = Buffer.alloc(4);
	size.writeUInt32LE(data.length);
	const bytes = execFileSync(host, [sender], { ...options, input: Buffer.concat([size, data]) });
	assert.equal(bytes.readUInt32LE(), bytes.length - 4);
	return JSON.parse(bytes.subarray(4));
}
let server;
try {
	assert.equal(process.platform, "darwin");
	const source = fileURLToPath(new URL("../../apps/desktop/src-tauri/src/browser_host.rs", import.meta.url));
	writeFileSync(
		join(temp, "Cargo.toml"),
		`[package]
name="yonder-host-check"
version="0.1.0"
edition="2021"
[[bin]]
name="host"
path="main.rs"
[dependencies]
serde_json="=1.0.145"
tempfile="=3.27.0"
libc="0.2"
`,
	);
	writeFileSync(
		join(temp, "main.rs"),
		`#[allow(dead_code)] #[path=${JSON.stringify(source)}] mod browser_host;
fn main(){
 if browser_host::dispatch(){return;}
 let host=browser_host::BrowserHost::default();
 host.reconcile(Some("c".repeat(32)));
 let mut line=String::new();
 std::io::stdin().read_line(&mut line).unwrap();
 host.reconcile(None);
}`,
	);
	execFileSync("cargo", ["build", "--offline", "-q", "-j1"], {
		cwd: temp,
		env: { ...process.env, YONDER_CHROME_EXTENSION_ID: "a".repeat(32), CARGO_TARGET_DIR: join(temp, "target") },
	});
	if (process.argv.includes("--official")) {
		const tests = execFileSync(
			"cargo",
			[
				"test",
				"--offline",
				"-j1",
				"official::tests::",
				"--",
				"--include-ignored",
				"--skip",
				"existing_chrome",
				"--test-threads=1",
			],
			{
				cwd: temp,
				encoding: "utf8",
				env: { ...process.env, YONDER_TEST_BSK: resolve(process.argv[2]), CARGO_TARGET_DIR: join(temp, "target") },
			},
		);
		assert.match(tests, /fallback_upgrade_and_borrow \.\.\. ok/);
		assert.match(tests, /no_protocol_guess \.\.\. ok/);
		console.log("PASS official CLI fallback, upgrade, reuse and protocol guard");
	}
	mkdirSync(join(temp, "MacOS"));
	mkdirSync(join(temp, "Resources/browser"), { recursive: true });
	copyFileSync(join(temp, "target/debug/host"), host);
	assert.ok(!existsSync(home));
	copyFileSync(resolve(process.argv[2]), binary);
	assert.equal(execFileSync(binary, ["--version"], options).toString().trim(), "bsk 0.7.1");
	assert.equal(message(origin, "pair").error, "pairing_unavailable");
	const registration = join(
		temp,
		"Library/Application Support/Google/Chrome/NativeMessagingHosts/app.yonder.browser.json",
	);
	assert.ok(!existsSync(registration));
	server = spawn(host, [], { env, stdio: ["pipe", "ignore", "ignore"] });
	let ready = false;
	for (let i = 0; i < 30 && server.exitCode === null; i++) {
		await wait(100);
		try {
			if (!existsSync(join(home, "..", "active"))) continue;
			const state = JSON.parse(execFileSync(binary, ["status", "--json"], options));
			ready =
				readFileSync(join(home, "..", "active"), "utf8") === `${"c".repeat(32)} ${state.pid}` &&
				state.ws_port === 53841;
			if (ready) break;
		} catch {}
	}
	assert.ok(ready, "Isolated service unavailable");
	const manifest = JSON.parse(readFileSync(registration, "utf8"));
	assert.deepEqual(manifest.allowed_origins, [origin]);
	assert.equal(manifest.path, host);
	assert.equal(message(origin.replaceAll("aaaa", "bbbb"), "pair").error, "pairing_unavailable");
	assert.equal(message(origin, "open").error, "pairing_unavailable");
	const { link } = message(origin, "pair");
	assert.ok(link);
	const authorize = () =>
		fetch("http://127.0.0.1:53841/extension/authorize", {
			method: "POST",
			redirect: "error",
			signal: AbortSignal.timeout(3000),
			headers: { Authorization: "Bearer " + new URL(link).hash.slice(1), "Content-Type": "application/json" },
			body: JSON.stringify({ action: "pair", next_token: randomBytes(32).toString("base64url"), label: "Yonder test" }),
		});
	const initial = await authorize();
	assert.equal(initial.status, 200);
	assert.ok((await initial.json()).device_id);
	assert.ok([401, 403].includes((await authorize()).status));
	const stopped = once(server, "exit");
	server.stdin.end();
	await stopped;
	assert.ok(!existsSync(join(home, "..", "active")));
	assert.equal(message(origin, "pair").error, "pairing_unavailable");
	console.log(
		"PASS empty host directory, registration, wrong origin, wrong action, pairing, replay rejection, revocation",
	);
} finally {
	if (server && server.exitCode === null) {
		const ended = once(server, "exit");
		server.stdin.end();
		await ended;
	}
	rmSync(temp, { recursive: true, force: true });
}
