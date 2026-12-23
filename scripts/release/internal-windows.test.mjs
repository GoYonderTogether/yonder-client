import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	checkInternalBinary,
	checkNsis,
	checkSigned,
	releaseOverrides,
	signUpdater,
	updaterSignerEnv,
	windowsPlan,
} from "./internal-windows.mjs";

function fakeKey(id, body) {
	const raw = Buffer.concat([Buffer.from("Ed"), Buffer.alloc(8, id), Buffer.alloc(32, body)]);
	return Buffer.from(`untrusted comment: ${id}\n${raw.toString("base64")}`).toString("base64");
}
const env = {
	YONDER_INTERNAL_UPDATER_PUBKEY: fakeKey(1, 1),
	TAURI_UPDATER_PUBKEY: fakeKey(2, 2),
	VITE_API_BASE: "https://lab.example.org",
	YONDER_INTERNAL_WINDOWS_CERT_SHA256: "a".repeat(64),
	YONDER_INTERNAL_WINDOWS_PRODUCTION_CERT_SHA256: "b".repeat(64),
	YONDER_INTERNAL_WINDOWS_CERT_THUMBPRINT: "1".repeat(40),
	YONDER_INTERNAL_WINDOWS_TIMESTAMP_URL: "https://stamp.example.org/",
};
const revision = "a".repeat(40);
const version = "0.3.26122301";

test("NSIS can only install the isolated app for this user and forbids downgrades", () => {
	const plan = windowsPlan(env, revision, version, "x64");
	assert.equal(plan.target, "windows-x86_64");
	assert.equal(windowsPlan(env, revision, version, "arm64").target, "windows-aarch64");
	assert.match(plan.config.identifier, /^dev\.yonder\.desktop\.internal\.x[a-f0-9]{16}$/);
	assert.equal(plan.config.mainBinaryName, "yonder-internal");
	assert.equal(plan.config.productName, "Yonder Internal");
	assert.deepEqual(plan.config.bundle.targets, ["nsis"]);
	assert.equal(plan.config.bundle.windows.allowDowngrades, false);
	assert.equal(plan.config.bundle.windows.nsis.installMode, "currentUser");
	assert.equal(plan.config.bundle.windows.nsis.installerHooks, "nsis/verify-authenticode.nsh");
	assert.equal(plan.config.plugins.updater, null);
	assert.equal(plan.config.bundle.createUpdaterArtifacts, false);
	assert(!JSON.stringify(plan.config.app.security.capabilities).includes("updater:"));
	assert.equal(plan.pubkey, env.YONDER_INTERNAL_UPDATER_PUBKEY);
});

test("an unsigned production channel still requires a pinned internal certificate", () => {
	const source = { ...env, YONDER_INTERNAL_WINDOWS_PRODUCTION_CERT_SHA256: "unsigned" };
	assert.equal(windowsPlan(source, revision, version, "x64").pin, env.YONDER_INTERNAL_WINDOWS_CERT_SHA256);
	assert.throws(() => windowsPlan({ ...source, YONDER_INTERNAL_WINDOWS_CERT_SHA256: "" }, revision, version, "x64"));
	assert.throws(() =>
		windowsPlan({ ...source, WINDOWS_SIGNING_CERTIFICATE_THUMBPRINT: "2".repeat(40) }, revision, version, "x64"),
	);
});

test("reject production, local, unpinned, shared or ambiguous signing inputs", () => {
	for (const change of [
		{ VITE_API_BASE: "https://dl.zethai.cn" },
		{ YONDER_INTERNAL_ORIGIN: "https://other.example.org" },
		{ TAURI_UPDATER_PUBKEY: fakeKey(9, 1) },
		{ YONDER_INTERNAL_UPDATER_PUBKEY: undefined },
		{ VITE_API_BASE: "https://yonderbot.net" },
		{ VITE_API_BASE: "http://127.0.0.1:8098" },
		{ YONDER_INTERNAL_WINDOWS_TIMESTAMP_URL: "https://a:b@stamp.example.org" },
		{ YONDER_INTERNAL_WINDOWS_CERT_SHA256: "" },
		{ YONDER_INTERNAL_WINDOWS_PRODUCTION_CERT_SHA256: undefined },
		{ YONDER_INTERNAL_WINDOWS_PRODUCTION_CERT_SHA256: env.YONDER_INTERNAL_WINDOWS_CERT_SHA256 },
		{ WINDOWS_SIGNING_CERTIFICATE_THUMBPRINT: env.YONDER_INTERNAL_WINDOWS_CERT_THUMBPRINT },
	])
		assert.throws(() => windowsPlan({ ...env, ...change }, revision, version, "x64"));
	assert.throws(() => windowsPlan(env, "abc", version, "x64"));
	assert.throws(() => windowsPlan(env, revision, version, "ia32"));
	assert.throws(() => windowsPlan(env, revision, "0.1.1", "x64"));
});

test("valid Authenticode must match the pinned certificate, timestamp, product and version", () => {
	const plan = windowsPlan(env, revision, version, "x64");
	const info = { valid: true, timestamp: true, pin: plan.pin, version, name: "Yonder Internal", debug: false };
	checkSigned(info, plan);
	for (const change of [
		{ name: "Yonder" },
		{ debug: true },
		{ timestamp: false },
		{ valid: false },
		{ pin: "b".repeat(64) },
		{ version: "0.3.26122201" },
	])
		assert.throws(() => checkSigned({ ...info, ...change }, plan));
});

test("reject plain Windows executables, embedded markers, uninstallers and truncated archives", () => {
	const exe = Buffer.alloc(2048);
	exe.write("MZ");
	exe.writeUInt32LE(64, 60);
	exe.write("PE", 64);
	exe.writeUInt16LE(1, 70);
	exe.writeUInt32LE(512, 88 + 16);
	exe.writeUInt32LE(512, 88 + 20);
	assert.throws(() => checkNsis(exe));
	const header = Buffer.alloc(28);
	header.writeUInt32LE(0xdeadbeef, 4);
	header.write("NullsoftInst", 8);
	header.writeUInt32LE(80, 20);
	header.writeUInt32LE(512, 24);
	header.copy(exe, 512);
	assert.throws(() => checkNsis(exe));
	header.copy(exe, 1024);
	checkNsis(exe);
	assert.throws(() => checkNsis(exe.subarray(0, 1500)));
	exe.writeUInt32LE(1, 1024);
	assert.throws(() => checkNsis(exe));
});

test("only the isolated updater key reaches the signer, with a version bound to the NSIS payload", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "internal-test-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const installer = join(dir, "installer.exe");
	const bytes = Buffer.from("mock payload");
	writeFileSync(installer, bytes);
	const plan = windowsPlan(env, revision, version, "x64");
	const secrets = {
		...env,
		YONDER_INTERNAL_UPDATER_PRIVATE_KEY: "mock-private-material",
		YONDER_INTERNAL_UPDATER_PASSWORD: "mock-password",
	};
	assert.throws(() => updaterSignerEnv(env));
	assert.throws(() => updaterSignerEnv({ ...secrets, TAURI_SIGNING_PRIVATE_KEY: "other" }));
	assert.throws(() => updaterSignerEnv({ ...secrets, TAURI_SIGNING_PRIVATE_KEY_PATH: "other" }));
	let count = 0;
	const run = (file, args, overrides) => {
		assert.equal(file, process.execPath);
		assert.deepEqual(args.slice(1), ["signer", "sign", "--app-version", version, installer]);
		assert.deepEqual(overrides, {
			TAURI_SIGNING_PRIVATE_KEY: "mock-private-material",
			TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "mock-password",
		});
		count++;
		writeFileSync(`${installer}.sig`, "invalid");
	};
	assert.throws(() => signUpdater(installer, Buffer.from("changed"), plan, secrets, run));
	assert.equal(count, 0);
	assert.throws(() => signUpdater(installer, bytes, plan, secrets, run), /updater/);
	assert.equal(count, 1);
	assert.throws(() => signUpdater(installer, bytes, plan, secrets, run));
	assert.equal(count, 1);
});

test("the dedicated desktop build receives the release flag and two public keys only", () => {
	const settings = {
		...env,
		TAURI_YONDER_INTERNAL_RELEASE: "other",
		TAURI_YONDER_INTERNAL_UPDATER_PUBKEY: "overridden",
		YONDER_INTERNAL_UPDATER_PRIVATE_KEY: "mock-private",
		YONDER_INTERNAL_UPDATER_PASSWORD: "mock",
	};
	assert.deepEqual(releaseOverrides(settings), {
		TAURI_YONDER_INTERNAL_RELEASE: "desktop",
		TAURI_YONDER_INTERNAL_UPDATER_PUBKEY: env.YONDER_INTERNAL_UPDATER_PUBKEY,
		TAURI_UPDATER_PUBKEY: env.TAURI_UPDATER_PUBKEY,
	});
	assert.throws(() => releaseOverrides({ ...settings, YONDER_INTERNAL_UPDATER_PUBKEY: fakeKey(15, 2) }));
});

test("a portable build with the same app ID and no isolated updater key cannot be distributed", () => {
	const plan = windowsPlan(env, revision, version, "x64");
	const id = Buffer.from(plan.config.identifier);
	assert.throws(() => checkInternalBinary(id, plan));
	assert.throws(() => checkInternalBinary(Buffer.concat([id, Buffer.from(env.TAURI_UPDATER_PUBKEY)]), plan));
	checkInternalBinary(Buffer.concat([id, Buffer.from(plan.pubkey)]), plan);
});
