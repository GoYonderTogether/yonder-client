import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { androidPlan } from "./internal-android.mjs";
import { buildShared, stageSharedPlugin } from "./internal-android-shared.mjs";
import { signingPolicy, verifyPackage, verifySource } from "./internal-android-sign.mjs";

const env = {
	YONDER_INTERNAL_ORIGIN: "https://lab.example",
	YONDER_INTERNAL_APK_CERT_SHA256: "a".repeat(64),
	YONDER_INTERNAL_APK_DEBUG_CERT_SHA256: "b".repeat(64),
	YONDER_INTERNAL_APK_PRODUCTION_CERT_SHA256: "c".repeat(64),
};
const version = "0.3.26122205",
	commit = "d".repeat(40);
const base = signingPolicy(env);
const plan = { ...base.plan, updates: true, updateCertificate: base.release };

test("temporary plans ignore opt-in Vite flags; shared builds reject another origin and secrets", () => {
	const temp = androidPlan({
		...env,
		VITE_YONDER_ENVIRONMENT: "internal",
		VITE_API_BASE: plan.origin,
		VITE_YONDER_INTERNAL_UPDATES: "android",
	});
	assert.equal(temp.updates, false);
	assert.throws(() => buildShared(["plan", commit, version], env), /shared origin/);
	assert.throws(
		() => buildShared(["build", commit, version], { ...env, YONDER_INTERNAL_APK_KEYSTORE_BASE64: "placeholder" }),
		/signing secrets/,
	);
});

test("only the temporary stub is replaced in the isolated generated tree", (t) => {
	const app = mkdtempSync(join(tmpdir(), "isolated-android-"));
	t.after(() => rmSync(app, { recursive: true, force: true }));
	const main = join(app, "src/main");
	const java = join(main, "java/net/yonderbot/app");
	mkdirSync(java, { recursive: true });
	mkdirSync(join(main, "res/xml"), { recursive: true });
	const manifest = join(main, "AndroidManifest.xml"),
		plugin = join(java, "UpdatePlugin.kt");
	writeFileSync(
		manifest,
		`<manifest><application><provider android:authorities="\${applicationId}.fileprovider" /></application></manifest>`,
	);
	writeFileSync(plugin, "unrelated");
	assert.throws(() => stageSharedPlugin(app, plan), /stub/);
	assert.equal(readFileSync(plugin, "utf8"), "unrelated");
	writeFileSync(plugin, "class UpdatePlugin(activity: Activity) : Plugin(activity)");
	stageSharedPlugin(app, plan);
	const kt = readFileSync(plugin, "utf8");
	for (const value of [plan.origin, plan.applicationId, base.release]) assert(kt.includes(value));
	assert(!kt.includes("__INTERNAL_"));
	const xml = readFileSync(manifest, "utf8");
	assert(xml.includes("REQUEST_INSTALL_PACKAGES") && xml.includes('android:exported="false"'));
	assert.match(readFileSync(join(main, "res/xml/internal_update_paths.xml"), "utf8"), /path="internal-updates\/"/);
	assert.throws(() => stageSharedPlugin(app, plan), /manifest/);
});

test("updater permission requires a dedicated build receipt bound to the expected certificate", () => {
	const apk = Buffer.from("apk");
	const hash = createHash("sha256").update(apk).digest("hex");
	const record = {
		id: plan.applicationId,
		origin: plan.origin,
		host: "darwin",
		platform: "android",
		shared: true,
		localOnly: false,
		dirty: false,
		updateCertificate: base.release,
		commit,
		hash,
	};
	const manifest = { ...plan, version, sha256: hash };
	verifySource(record, manifest, apk, plan, commit, version);
	for (const changed of [{ shared: false }, { localOnly: true }, { updateCertificate: base.debug }])
		assert.throws(() => verifySource({ ...record, ...changed }, manifest, apk, plan, commit, version));
	assert.throws(() => verifySource(record, manifest, apk, base.plan, commit, version));
	const info = `package: name='${plan.applicationId}' versionCode='26122205' versionName='${version}'
native-code: 'arm64-v8a'`;
	const permission = "\nuses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'";
	const cert = `Signer #1 certificate SHA-256 digest: ${base.release}\n`;
	const shared = { ...base, plan };
	verifyPackage(info + permission, cert, shared, version, false);
	assert.throws(() => verifyPackage(info, cert, shared, version, false));
	assert.throws(() => verifyPackage(info + permission, cert, base, version, false));
});
