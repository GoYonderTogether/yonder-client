import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkBundle, checkSource, isolatedUpdaterKey, releasePlan } from "./internal-macos-release.mjs";

const plan = {
	applicationId: "dev.yonder.desktop.internal.x0123456789abcdef",
	revision: "a".repeat(40),
	version: "0.3.26122301",
	requirement: "fake requirement",
	pubkey: "fake updater pin",
};

test("only clean main at the exact revision is eligible before and after packaging", () => {
	const git =
		(status, branch = "main", head = plan.revision) =>
		(cmd) =>
			({ status, branch, "rev-parse": head })[cmd];
	checkSource(plan, git(""));
	for (const source of [git("?? extra"), git("M app"), git("", "release"), git("", "main", "b".repeat(40))])
		assert.throws(() => checkSource(plan, source), /clean main/);
});

test("production, arbitrary HTTPS and temporary loopback origins are not release sites", () => {
	for (const VITE_API_BASE of ["https://yonderbot.net", "https://example.org", "http://127.0.0.1:8080"]) {
		assert.throws(() => releasePlan(plan.revision, plan.version, { VITE_API_BASE }), /origin/);
	}
});

test("internal updater cannot reuse the production key under a different key ID", () => {
	const fake = (id, fill) => {
		const raw = Buffer.concat([Buffer.from("Ed"), Buffer.alloc(8, id), Buffer.alloc(32, fill)]);
		return Buffer.from(`untrusted comment: ${id}\n${raw.toString("base64")}`).toString("base64");
	};
	const env = { TAURI_UPDATER_PUBKEY: fake(1, 1), YONDER_INTERNAL_UPDATER_PUBKEY: fake(2, 2) };
	assert.equal(isolatedUpdaterKey(env), env.YONDER_INTERNAL_UPDATER_PUBKEY);
	assert.throws(() => isolatedUpdaterKey({ ...env, YONDER_INTERNAL_UPDATER_PUBKEY: fake(3, 1) }), /Production/);
	assert.throws(() => isolatedUpdaterKey({ TAURI_UPDATER_PUBKEY: fake(1, 2) }));
});

test("recheck extracted app identity, architecture, Developer ID requirement, executable and tree", (t) => {
	const folder = mkdtempSync(join(tmpdir(), "internal-mac-test-"));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	const dir = join(folder, "小未内测.app/Contents/MacOS");
	mkdirSync(dir, { recursive: true });
	const bin = join(dir, "yonder-internal");
	writeFileSync(bin, plan.applicationId + plan.pubkey);
	const props = {
		CFBundleIdentifier: plan.applicationId,
		CFBundleDisplayName: "小未内测",
		CFBundleExecutable: "yonder-internal",
		CFBundleShortVersionString: plan.version,
	};
	let arch = "arm64";
	let verified = false;
	const run = (cmd, args) => {
		if (cmd === "/usr/bin/plutil") return props[args[1]];
		if (cmd === "/usr/bin/lipo") return arch;
		assert.equal(cmd, "/usr/bin/codesign");
		assert.deepEqual(args.slice(0, -1), ["--verify", "--deep", "--strict", "-R=fake requirement"]);
		verified = true;
	};
	const check = () => checkBundle(folder, plan, run, true);
	assert.equal(check(), "darwin-aarch64");
	assert.equal(verified, true);
	arch = "x86_64";
	assert.equal(check(), "darwin-x86_64");
	arch = "x86_64 arm64";
	assert.throws(check, /architecture/);
	arch = "arm64";
	for (const key of Object.keys(props)) {
		const old = props[key];
		props[key] = "dev.yonder.desktop";
		assert.throws(check, /identity/);
		props[key] = old;
	}
	writeFileSync(bin, plan.applicationId);
	assert.throws(check, /identity/);
	writeFileSync(bin, "dev.yonder.desktop");
	assert.throws(check, /identity/);
	writeFileSync(bin, plan.applicationId + plan.pubkey);
	symlinkSync(bin, join(dir, "link"));
	assert.throws(check, /Unsafe/);
	writeFileSync(join(folder, "unrelated"), "");
	assert.throws(check, /single internal app/);
});

test("temporary desktops and mobile builds ignore updater settings, shared mode requires distinct keys and pinned origin", async () => {
	const { buildEnvironment, nativePlan } = await import("./internal-native.mjs");
	const fakeKey = (id) => {
		const bytes = Buffer.concat([Buffer.from("Ed"), Buffer.alloc(40, id)]);
		return Buffer.from(`untrusted comment: test\n${bytes.toString("base64")}`).toString("base64");
	};
	const source = {
		VITE_API_BASE: "https://lab.example.org",
		VITE_YONDER_ENVIRONMENT: "internal",
		VITE_YONDER_INTERNAL_UPDATES: "desktop",
		TAURI_YONDER_INTERNAL_UPDATER_PUBKEY: fakeKey(1),
		TAURI_UPDATER_PUBKEY: fakeKey(2),
		YONDER_INTERNAL_UPDATER_PRIVATE_KEY: "synthetic",
	};
	const shared = { ...source, TAURI_YONDER_INTERNAL_RELEASE: "desktop" };
	for (const platform of ["macos", "windows", "ios"]) {
		const plan = nativePlan(platform, source);
		const temporary = buildEnvironment(plan, platform === "ios" ? shared : source);
		assert.equal(temporary.VITE_YONDER_INTERNAL_UPDATES, undefined);
		assert.equal(temporary.TAURI_YONDER_INTERNAL_UPDATER_PUBKEY, undefined);
		assert.equal(temporary.TAURI_UPDATER_PUBKEY, undefined);
		assert.equal(temporary.YONDER_INTERNAL_UPDATER_PRIVATE_KEY, undefined);
		if (platform === "ios") continue;
		assert.throws(() => buildEnvironment(plan, shared), /scope/);
		assert.throws(() => buildEnvironment(plan, { ...shared, TAURI_UPDATER_PUBKEY: fakeKey(1) }), /Production/);
	}
});
