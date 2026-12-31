import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { APK_OBJECT, buildManifest, LATEST_OBJECT, sha256, versionedApkPath } from "./android.mjs";
import { buildDesktopManifest, uploadDesktopRelease, verifyUpdaterSignature } from "./desktop.mjs";
import { promoteNative } from "./promote-native.mjs";
import { updaterConfig } from "./tauri-updater-config.mjs";

const version = "0.3.26111502";
function signedArtifact(artifact, signedVersion = version) {
	const { privateKey, publicKey } = generateKeyPairSync("ed25519");
	const id = randomBytes(8);
	const rawKey = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
	const pubkey = Buffer.from(
		`untrusted comment: public key\n${Buffer.concat([Buffer.from("Ed"), id, rawKey]).toString("base64")}\n`,
	).toString("base64");
	const payloadSignature = sign(null, createHash("blake2b512").update(artifact).digest(), privateKey);
	const comment = `timestamp:1\tfile:Yonder.app.tar.gz\tversion:${signedVersion}`;
	const globalSignature = sign(null, Buffer.concat([payloadSignature, Buffer.from(comment)]), privateKey);
	const signature = Buffer.from(
		`untrusted comment: signature\n${Buffer.concat([Buffer.from("ED"), id, payloadSignature]).toString("base64")}\ntrusted comment: ${comment}\n${globalSignature.toString("base64")}\n`,
	).toString("base64");
	return { pubkey, signature };
}

test("desktop labels share the product name while the Linux package keeps its install identity", () => {
	const desktop = new URL("../../apps/desktop/src-tauri/", import.meta.url);
	const config = JSON.parse(readFileSync(new URL("tauri.conf.json", desktop)));
	assert.equal(config.productName, "小未");
	assert.equal(config.app.windows[0].title, config.productName);
	assert.equal(config.identifier, "dev.yonder.desktop");
	// Tauri also builds the AppImage launcher from the Debian desktop template.
	const linux = JSON.parse(readFileSync(new URL("tauri.linux.conf.json", desktop)));
	assert.equal(linux.productName, "Yonder");
	const entry = readFileSync(new URL(linux.bundle.linux.deb.desktopTemplate, desktop), "utf8");
	assert.equal(entry.match(/^Name=(.+)$/m)?.[1], config.productName);
	assert.match(entry, /^Exec=\{\{exec\}\}/m);
});

test("release overlay requires a valid public key and current release version", () => {
	const { pubkey } = signedArtifact(Buffer.from("artifact"));
	assert.deepEqual(updaterConfig({ pubkey, version }), { version, plugins: { updater: { pubkey } } });
	assert.throws(() => updaterConfig({ version }), /TAURI_UPDATER_PUBKEY/);
	assert.throws(() => updaterConfig({ pubkey: "placeholder", version }), /base64|公钥/);
	assert.throws(() => updaterConfig({ pubkey, version: "invalid" }), /版本号/);
});

test("Windows release overlay requires a complete SHA-256 Authenticode signing setup", () => {
	const { pubkey } = signedArtifact(Buffer.from("artifact"));
	const thumbprint = "ab".repeat(20);
	const timestampUrls = ["https://timestamp.example.com/rfc3161", "http://timestamp.digicert.com/"];
	for (const timestampUrl of timestampUrls) {
		assert.deepEqual(
			updaterConfig({
				pubkey,
				version,
				windowsSigningThumbprint: thumbprint,
				windowsSigningTimestampUrl: timestampUrl,
			}),
			{
				version,
				plugins: { updater: { pubkey } },
				bundle: {
					windows: {
						certificateThumbprint: thumbprint.toUpperCase(),
						digestAlgorithm: "sha256",
						timestampUrl,
						tsp: true,
						nsis: { installerHooks: "nsis/verify-authenticode.nsh" },
					},
				},
			},
		);
	}
	assert.throws(() => updaterConfig({ pubkey, version, windowsSigningTimestampUrl: timestampUrls[0] }), /THUMBPRINT/);
	for (const timestamp of ["", "file:///timestamp", "https://user:secret@timestamp.example.com/"]) {
		assert.throws(
			() =>
				updaterConfig({ pubkey, version, windowsSigningThumbprint: thumbprint, windowsSigningTimestampUrl: timestamp }),
			/TIMESTAMP_URL/,
		);
	}
});

test("signature binds bytes, public key, and the trusted release version", () => {
	const artifact = Buffer.from("original archive");
	const { pubkey, signature } = signedArtifact(artifact);
	assert.equal(verifyUpdaterSignature({ artifact, signature, pubkey, version }), signature);
	assert.throws(
		() => verifyUpdaterSignature({ artifact: Buffer.from("changed"), signature, pubkey, version }),
		/签名验证失败/,
	);
	assert.throws(
		() => verifyUpdaterSignature({ artifact, signature, pubkey: signedArtifact(artifact).pubkey, version }),
		/公钥不匹配/,
	);
	assert.throws(() => verifyUpdaterSignature({ artifact, signature, pubkey, version: "0.3.26111503" }), /版本/);
	assert.throws(() => verifyUpdaterSignature({ artifact, signature: "fake", pubkey, version }), /签名/);
});

test("manifest uses Tauri static schema and only the selected platform", () => {
	const manifest = buildDesktopManifest({
		version,
		target: "darwin-aarch64",
		artifactName: "Yonder.app.tar.gz",
		signature: "sig",
		publishedAt: "2026-11-15T00:00:00Z",
	});
	assert.deepEqual(manifest, {
		version,
		pub_date: "2026-11-15T00:00:00Z",
		platforms: {
			"darwin-aarch64": { signature: "sig", url: `https://dl.zethai.cn/desktop/${version}/Yonder.app.tar.gz` },
		},
	});
	assert.throws(
		() => buildDesktopManifest({ version, target: "darwin-aarch64", artifactName: "../archive", signature: "sig" }),
		/更新包/,
	);
});

test("stable promotion cannot write anything when the exact tested build is missing", async () => {
	await assert.rejects(
		promoteNative({
			version,
			transport: {
				getObject: async () => null,
				getPublicReleaseObject: async () => assert.fail("must verify the pinned candidate manifest first"),
				putObject: async () => assert.fail("must keep stable untouched"),
			},
		}),
		/候选产物尚未核验/,
	);
});

test("stable promotion waits for the exact new Android alias before touching any manifest", async () => {
	const desktop = Buffer.from("desktop");
	const { pubkey, signature } = signedArtifact(desktop);
	const android = Buffer.from("new android");
	const previous = Buffer.from("old android");
	const wrong = Buffer.from("bad android");
	const manifests = new Map([
		[
			`beta/desktop/${version}/darwin.json`,
			buildDesktopManifest({ version, target: "darwin-aarch64", artifactName: "Yonder.app.tar.gz", signature }),
		],
		[
			`beta/desktop/${version}/windows.json`,
			buildDesktopManifest({
				version,
				target: "windows-x86_64",
				artifactName: `Yonder_${version}_x64-setup.exe`,
				signature,
			}),
		],
		[`beta/android/${version}/latest.json`, buildManifest({ version, versionCode: 26111502, apk: android })],
		[
			LATEST_OBJECT,
			{ version: "0.3.26111501", versionCode: 26111501, size: previous.length, sha256: sha256(previous) },
		],
	]);
	for (const scenario of [
		{ versioned: android, aliases: [previous, previous, android], waits: [2_000, 8_000], succeeds: true },
		{
			versioned: android,
			aliases: [previous, previous, previous, previous],
			waits: [2_000, 8_000, 20_000],
			succeeds: false,
		},
		{ versioned: android, aliases: [wrong], waits: [], succeeds: false },
		{ versioned: wrong, aliases: [], waits: [], succeeds: false },
	]) {
		const writes = [];
		const waits = [];
		let aliasReads = 0;
		const promotion = promoteNative({
			version,
			pubkey,
			sleepImpl: async (ms) => waits.push(ms),
			transport: {
				getObject: async ({ key }) => (manifests.has(key) ? Buffer.from(JSON.stringify(manifests.get(key))) : null),
				getPublicReleaseObject: async (key) => {
					if (key === versionedApkPath(version)) return scenario.versioned;
					if (key !== APK_OBJECT) return desktop;
					assert.deepEqual(writes, [APK_OBJECT]);
					return scenario.aliases[aliasReads++];
				},
				putObject: async ({ key, copyFrom }) => {
					if (key === APK_OBJECT) assert.equal(copyFrom, versionedApkPath(version));
					writes.push(key);
				},
			},
		});
		if (scenario.succeeds) await promotion;
		else await assert.rejects(promotion, /候选 APK 与清单不一致/);
		assert.equal(aliasReads, scenario.aliases.length);
		assert.deepEqual(waits, scenario.waits);
		assert.deepEqual(
			writes,
			scenario.succeeds
				? [APK_OBJECT, "desktop/darwin.json", "desktop/windows.json", LATEST_OBJECT]
				: scenario.aliases.length
					? [APK_OBJECT]
					: [],
		);
	}
});

test("publishing validates signature, rejects rollback, and uploads artifact before manifest", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "yonder-update-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const artifact = Buffer.from("archive");
	const { pubkey, signature } = signedArtifact(artifact);
	const artifactPath = join(dir, "Yonder.app.tar.gz");
	const signaturePath = `${artifactPath}.sig`;
	writeFileSync(artifactPath, artifact);
	writeFileSync(signaturePath, signature);
	const calls = [];
	let currentVersion = "0.3.26111499";
	let publicArtifact = artifact;
	const transport = {
		async getObject({ key }) {
			calls.push(`GET ${key}`);
			return Buffer.from(JSON.stringify({ version: currentVersion }));
		},
		async putObject({ key }) {
			calls.push(`PUT ${key}`);
		},
		async getPublicReleaseObject(key) {
			calls.push(`PUBLIC GET ${key}`);
			return publicArtifact;
		},
	};
	const options = { version, target: "darwin-aarch64", artifactPath, signaturePath, pubkey, transport, log: () => {} };
	await uploadDesktopRelease(options);
	assert.deepEqual(calls, [
		"GET desktop/darwin.json",
		`PUT desktop/${version}/Yonder.app.tar.gz`,
		`PUBLIC GET desktop/${version}/Yonder.app.tar.gz`,
		"PUT desktop/darwin.json",
	]);
	calls.length = 0;
	publicArtifact = Buffer.from("stale CDN bytes");
	await assert.rejects(uploadDesktopRelease(options), /公开下载与待发布更新包不一致/);
	assert.deepEqual(calls, [
		"GET desktop/darwin.json",
		`PUT desktop/${version}/Yonder.app.tar.gz`,
		`PUBLIC GET desktop/${version}/Yonder.app.tar.gz`,
	]);
	calls.length = 0;
	currentVersion = "0.3.26111510";
	await assert.rejects(uploadDesktopRelease(options), /低于线上/);
	assert.deepEqual(calls, ["GET desktop/darwin.json"]);
	calls.length = 0;
	writeFileSync(artifactPath, "modified");
	await assert.rejects(uploadDesktopRelease(options), /签名验证失败/);
	assert.deepEqual(calls, []);
});

test("a stable desktop draft stages immutable signed artifacts and leaves both channel manifests untouched", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "yonder-stage-desktop-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const artifact = Buffer.from("archive");
	const { pubkey, signature } = signedArtifact(artifact);
	const artifactPath = join(dir, "Yonder.app.tar.gz");
	const signaturePath = `${artifactPath}.sig`;
	const installerPath = join(dir, `Yonder_${version}_aarch64.dmg`);
	writeFileSync(artifactPath, artifact);
	writeFileSync(signaturePath, signature);
	writeFileSync(installerPath, "installer");
	const objects = new Map();
	const writes = [];
	const transport = {
		getObject: async ({ key }) => objects.get(key),
		async putObject({ key, body, ossHeaders }) {
			assert.equal(ossHeaders["x-oss-forbid-overwrite"], "true");
			assert.equal(objects.has(key), false);
			objects.set(key, body);
			writes.push(key);
		},
		getPublicReleaseObject: async (key) => objects.get(key),
	};
	const options = {
		version,
		target: "darwin-aarch64",
		artifactPath,
		signaturePath,
		installerPath,
		pubkey,
		stageOnly: true,
		transport,
		log: () => {},
	};
	await uploadDesktopRelease(options);
	const expected = [
		`desktop/${version}/Yonder.app.tar.gz`,
		`desktop/${version}/Yonder_${version}_aarch64.dmg`,
		`beta/desktop/${version}/darwin.json`,
	];
	assert.deepEqual(writes, expected);
	await uploadDesktopRelease(options);
	assert.deepEqual(writes, expected);
	writeFileSync(installerPath, "different installer");
	await assert.rejects(uploadDesktopRelease(options), /已锁定制品内容/);
	assert.deepEqual(writes, expected);
});

test("Intel recovery only rebuilds the pinned Apple Silicon release", () => {
	const workflow = readFileSync(new URL("../../.github/workflows/desktop-release.yml", import.meta.url), "utf8");
	const mac = workflow.split("\n  macos:\n")[1].split("\n  windows:\n")[0];
	assert.match(workflow, /macos_intel_recovery:\n[^\n]+\n +type: boolean\n +default: false/);
	assert.ok(workflow.includes("!inputs.macos_recovery && !inputs.macos_intel_recovery && inputs.reuse_signed_run_id"));
	assert.match(workflow, /MACOS_RECOVERY: \$\{\{ inputs\.macos_recovery \|\| inputs\.macos_intel_recovery \}\}/);
	assert.ok(mac.includes("inputs.macos_intel_recovery && 'macos-15-intel'"));
	assert.ok(mac.includes("&& (inputs.macos_recovery || inputs.macos_intel_recovery)"));
	assert.match(mac, /ref: \$\{\{ needs\.resolve\.outputs\.commit \}\}/);
	assert.ok(mac.includes("tauri build --target aarch64-apple-darwin"));
	assert.ok(mac.includes('lipo "$contents/MacOS/$executable" -verify_arch arm64'));
	assert.ok(mac.includes('lipo "$binary" -verify_arch arm64'));
});

test("Mac-only recovery binds the original signed archive to the tagged checkout and DMG upload", {
	skip: process.platform === "win32",
}, (t) => {
	const workflow = readFileSync(new URL("../../.github/workflows/desktop-release.yml", import.meta.url), "utf8");
	const parser = workflow
		.split("python3 -c '\n")[1]
		.split('\n          \' "$job_name"')[0]
		.replace(/^ {10}/gm, "");
	const tmp = mkdtempSync(join(tmpdir(), "mac-recovery-"));
	t.after(() => rmSync(tmp, { recursive: true, force: true }));
	const commit = "a".repeat(40);
	const log = [
		["Run actions/checkout@v4", `ref: ${commit}`],
		["Run actions/checkout@v4", commit],
		["Run actions/checkout@v4", `VERSION: ${version}`],
		["Upload updater archive and manifest", "PUBLISH_MODE: --stage-only"],
		["Upload to GitHub Release", `##[group]Run gh release upload "v${version}" "dist/Yonder_${version}_aarch64.dmg"`],
		["Sign updater archive", signedArtifact(Buffer.from("archive")).signature],
	]
		.map(([step, value]) => `macOS dmg\t${step}\t2026-12-28T00:00:00Z ${value}`)
		.join("\n");
	function collect(input, name) {
		return spawnSync("python3", ["-c", parser, "macOS dmg", "Sign updater archive", version, join(tmp, name)], {
			env: { ...process.env, MACOS_RECOVERY: "true", EXPECTED_COMMIT: commit },
			input,
			encoding: "utf8",
		});
	}
	const ok = collect(log, "original");
	assert.equal(ok.status, 0, ok.stderr);
	for (const [i, mismatch] of [
		log.replace(commit, "b".repeat(40)),
		log.replace(version, "0.0.0"),
		log.replace("--stage-only", "--beta"),
		log.replace("aarch64.dmg", "wrong.dmg"),
	].entries()) {
		assert.notEqual(collect(mismatch, String(i)).status, 0);
	}
});
