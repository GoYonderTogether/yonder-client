import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { candidate, signingPolicy, verifyPackage, verifySource } from "./internal-android-sign.mjs";

const env = {
	YONDER_INTERNAL_ORIGIN: "https://lab.example",
	YONDER_INTERNAL_APK_CERT_SHA256: "a".repeat(64),
	YONDER_INTERNAL_APK_DEBUG_CERT_SHA256: "b".repeat(64),
	YONDER_INTERNAL_APK_PRODUCTION_CERT_SHA256: "c".repeat(64),
};
const policy = signingPolicy(env);
const { plan, debug, release } = policy;
const version = "0.3.26122205";
const commit = "d".repeat(40);
const apk = Buffer.from("fixture");
const hash = createHash("sha256").update(apk).digest("hex");
const record = {
	host: "darwin",
	platform: "android",
	localOnly: true,
	id: plan.applicationId,
	origin: plan.origin,
	dirty: false,
	hash,
	commit,
};
const manifest = { ...plan, version, sha256: hash };
const info = `package: name='${plan.applicationId}' versionCode='26122205' versionName='${version}'
native-code: 'arm64-v8a'`;
const cert = (name, pin) => `Signer #1 certificate DN: CN=${name}
Signer #1 certificate SHA-256 digest: ${pin}
`;

test("release requires three separate trusted pins and an isolated HTTPS origin", () => {
	for (const key of Object.keys(env)) assert.throws(() => signingPolicy({ ...env, [key]: undefined }));
	for (const override of [
		{ YONDER_INTERNAL_ORIGIN: "https://api.yonderbot.net" },
		{ YONDER_INTERNAL_APK_CERT_SHA256: debug },
		{ YONDER_INTERNAL_APK_PRODUCTION_CERT_SHA256: debug },
		{ YONDER_INTERNAL_APK_PRODUCTION_CERT_SHA256: `${env.YONDER_INTERNAL_APK_PRODUCTION_CERT_SHA256},${release}` },
		{ YONDER_INTERNAL_APK_CERT_SHA256: "invalid" },
	])
		assert.throws(() => signingPolicy({ ...env, ...override }));
});

test("clean source, exact revision, build plan, hash and version are bound together", () => {
	const check = (r = {}, m = {}, data = apk) =>
		verifySource({ ...record, ...r }, { ...manifest, ...m }, data, plan, commit, version);
	check();
	for (const values of [
		{ dirty: true },
		{ commit: "f".repeat(40) },
		{ id: "net.yonderbot.app" },
		{ localOnly: false },
		{ origin: "https://other.example" },
	])
		assert.throws(() => check(values));
	for (const values of [
		{ version: "0.3.26122206" },
		{ origin: "https://other.example" },
		{ sha256: release },
		{ target: "x86_64" },
		{ push: true },
		{ extra: true },
	])
		assert.throws(() => check({}, values));
	assert.throws(() => check({}, {}, Buffer.from("changed")));
});

test("only the trusted temporary signer can enter, only the isolated signer can leave", () => {
	const signed = cert("Internal", release);
	const temp = cert("Android Debug", debug);
	verifyPackage(info, temp, policy, version, true);
	verifyPackage(info, signed, policy, version, false);
	assert.throws(() => verifyPackage(info, signed, policy, version, true));
	for (const invalid of [
		temp,
		cert("Android Debug", release),
		cert("Internal", debug),
		signed + signed,
		`${signed}Signer #2 certificate DN: CN=Unknown`,
	])
		assert.throws(() => verifyPackage(info, invalid, policy, version, false));
	for (const invalid of [
		info.replace(plan.applicationId, "net.yonderbot.app"),
		info.replace("26122205", "26122206"),
		info.replace(version, "0.3.26122206"),
		info.replace("arm64-v8a", "x86"),
		`${info}\napplication-debuggable`,
		`${info}\nREQUEST_INSTALL_PACKAGES`,
	])
		assert.throws(() => verifyPackage(invalid, signed, policy, version, false));
});

test("untrusted receipt and symlink fail before reading signing material", (t) => {
	const dir = mkdtempSync(join(realpathSync(tmpdir()), "apk-check-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const input = join(dir, "receipt.json");
	writeFileSync(input, apk);
	symlinkSync(input, join(dir, "link"));
	const attempt = (name, digest) => candidate([join(dir, name), digest, commit, version, join(dir, "new")], env);
	assert.throws(() => attempt("receipt.json", debug), /Untrusted build receipt/);
	assert.throws(() => attempt("link", hash), /Unsafe input/);
});
