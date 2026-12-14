import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { firebaseResources, prepareAndroidNotifications } from "../../apps/desktop/android/prepare-notifications.mjs";
import { verifyAndroidPush } from "./android-push.mjs";

const config = JSON.stringify({
	project_info: { project_number: "1234", project_id: "isolated-qa" },
	client: [
		{ client_info: { android_client_info: { package_name: "other" } } },
		{
			client_info: {
				mobilesdk_app_id: "1:1234:android:abcd",
				android_client_info: { package_name: "net.yonderbot.app" },
			},
			api_key: [{ current_key: `A${"0".repeat(38)}` }],
		},
	],
});
const permissions =
	"package: net.yonderbot.app\n" +
	[
		"POST_NOTIFICATIONS",
		"RECORD_AUDIO",
		"CAMERA",
		"FOREGROUND_SERVICE_MICROPHONE",
		"READ_CONTACTS",
		"WRITE_CONTACTS",
		"READ_CALENDAR",
		"WRITE_CALENDAR",
		"ACCESS_COARSE_LOCATION",
		"ACCESS_FINE_LOCATION",
		"PACKAGE_USAGE_STATS",
	]
		.map((id) => `uses-permission: name='android.permission.${id}'`)
		.join("\n");
const manifest = [
	"net.yonderbot.app.YonderResourceNotificationListener",
	"android.permission.BIND_NOTIFICATION_LISTENER_SERVICE",
	"net.yonderbot.app.YonderFirebaseMessagingService",
	"com.google.firebase.MESSAGING_EVENT",
	"com.google.firebase.provider.FirebaseInitProvider",
]
	.map((id) => `A: android:name="${id}"`)
	.join("\n");

test("Android Google Services selects the package and rejects malformed or cross-project configs without echoing them", () => {
	assert.equal(firebaseResources(config).google_app_id, "1:1234:android:abcd");
	for (const invalid of [
		config.replace("net.yonderbot.app", "other"),
		config.replace("1:1234:", "1:4321:"),
		config.replace("current_key", "other"),
	])
		assert.throws(() => firebaseResources(invalid), /Expected Firebase/);
	assert.throws(() => firebaseResources("invalid-input"), { message: "Invalid Firebase Android configuration" });
});

test("Android init copies the validated client file and enables the Gradle plugin once", (t) => {
	const root = mkdtempSync(join(tmpdir(), "android-push-"));
	const prev = process.env.YONDER_FIREBASE_ANDROID_CONFIG;
	t.after(() => {
		if (prev === undefined) delete process.env.YONDER_FIREBASE_ANDROID_CONFIG;
		else process.env.YONDER_FIREBASE_ANDROID_CONFIG = prev;
		rmSync(root, { recursive: true, force: true });
	});
	const source = fileURLToPath(new URL("../../apps/desktop/android", import.meta.url));
	mkdirSync(join(root, "app/src/main/java/net/yonderbot/app"), { recursive: true });
	writeFileSync(join(root, "app/src/main/AndroidManifest.xml"), "<manifest><application></application></manifest>");
	const gradle = join(root, "app/build.gradle.kts");
	writeFileSync(gradle, "plugins {}\ndependencies {}");
	delete process.env.YONDER_FIREBASE_ANDROID_CONFIG;
	prepareAndroidNotifications(root, source);
	assert.doesNotMatch(readFileSync(gradle, "utf8"), /google-services/);
	process.env.YONDER_FIREBASE_ANDROID_CONFIG = join(root, "config.json");
	writeFileSync(process.env.YONDER_FIREBASE_ANDROID_CONFIG, config);
	prepareAndroidNotifications(root, source);
	prepareAndroidNotifications(root, source);
	assert.equal(readFileSync(join(root, "app/google-services.json"), "utf8"), config);
	assert.equal(readFileSync(gradle, "utf8").split('id("com.google.gms.google-services")').length, 2);
});

test("APK verification distinguishes intentional socket-only builds from a broken configured build", () => {
	const expected = firebaseResources(config);
	const dump = Object.entries(expected)
		.map(([key, value]) => `    resource 0x7f10001c string/${key}\n      () "${value}"`)
		.join("\n");
	assert.equal(verifyAndroidPush(permissions, manifest, ""), false);
	assert.equal(verifyAndroidPush(permissions, manifest, dump, expected), true);
	assert.throws(() => verifyAndroidPush(permissions, manifest, dump), /unverified/);
	assert.throws(() => verifyAndroidPush(permissions, manifest, "", expected), /google_app_id/);
	assert.throws(
		() => verifyAndroidPush(permissions, manifest, dump.replace("isolated-qa", "incorrect"), expected),
		/project_id/,
	);
	assert.throws(
		() => verifyAndroidPush(permissions.replace("POST_NOTIFICATIONS", ""), manifest, dump, expected),
		/POST_NOTIFICATIONS/,
	);
	assert.throws(() => verifyAndroidPush(`${permissions}android.permission.READ_SMS`, manifest, dump, expected), /SMS/);
	assert.throws(() => verifyAndroidPush(permissions, "", dump, expected), /YonderResourceNotificationListener/);
});
