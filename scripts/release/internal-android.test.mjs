import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { androidPlan, internalGradle, offlineMirror } from "./internal-android.mjs";

const env = { VITE_YONDER_ENVIRONMENT: "internal", VITE_API_BASE: "https://lab.example" };
test("internal Android APK identity is separate per HTTPS deployment", () => {
	const plan = androidPlan(env);
	assert.match(plan.applicationId, /^net\.yonderbot\.app\.internal\.x[a-f0-9]{16}$/);
	assert.deepEqual(plan, androidPlan({ ...env, VITE_API_BASE: "https://LAB.example/" }));
	assert.notEqual(plan.applicationId, androidPlan({ ...env, VITE_API_BASE: "https://other.example" }).applicationId);
	assert.throws(() => androidPlan({ ...env, VITE_YONDER_ENVIRONMENT: "production" }));
	for (const VITE_API_BASE of ["http://127.0.0.1:8080", "https://yonderbot.net", "https://dl.zethai.cn", undefined])
		assert.throws(() => androidPlan({ ...env, VITE_API_BASE }));
});
test("keeps JNI namespace but rejects signed or changed templates", () => {
	const plan = androidPlan(env);
	const template =
		'namespace = "net.yonderbot.app"\napplicationId = "net.yonderbot.app"\ngetByName("release") {\n}\nimplementation("com.google.firebase:firebase-messaging:25.0.2")\n';
	const build = internalGradle(template, plan);
	assert.ok(build.includes('namespace = "net.yonderbot.app"'));
	assert.ok(build.includes(`applicationId = "${plan.applicationId}"`));
	assert.ok(build.includes('signingConfigs.getByName("debug")'));
	assert.ok(!build.includes("firebase"));
	for (const invalid of [template + template, `${template}signingConfigs`, `${template}google-services`, ""])
		assert.throws(() => internalGradle(invalid, plan));
});

test("offline Maven includes verified versions only", (t) => {
	const repo = mkdtempSync(join(tmpdir(), "android-mirror-"));
	t.after(() => rmSync(repo, { recursive: true, force: true }));
	const dir = join(repo, "org/example/lib/1.0");
	mkdirSync(dir, { recursive: true });
	const file = join(dir, "lib-1.0.jar");
	writeFileSync(file, "abc");
	writeFileSync(
		join(repo, "manifest.json"),
		JSON.stringify({
			"org.example:lib:1.0": { "lib-1.0.jar": "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" },
		}),
	);
	const template = "repositories {\n google()\n}";
	assert.ok(offlineMirror(template, repo).includes('includeVersion("org.example", "lib", "1.0")'));
	writeFileSync(file, "tampered");
	assert.throws(() => offlineMirror(template, repo), /checksum/);
});
