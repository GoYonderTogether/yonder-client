import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { firebaseResources } from "../../apps/desktop/android/prepare-notifications.mjs";

const required = [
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
];

// Check the final manifest and default string values after shrinking. Never print the APK resource dump.
export function verifyAndroidPush(permissions, manifest, resources, expected) {
	if (!permissions.startsWith("package: net.yonderbot.app\n")) throw new Error("Unexpected APK package");
	for (const permission of required) {
		if (!permissions.includes(`name='android.permission.${permission}'`)) throw new Error(`APK missing ${permission}`);
	}
	if (permissions.includes("android.permission.READ_SMS")) throw new Error("Release APK requests SMS access");
	for (const component of [
		"net.yonderbot.app.YonderResourceNotificationListener",
		"android.permission.BIND_NOTIFICATION_LISTENER_SERVICE",
		"net.yonderbot.app.YonderFirebaseMessagingService",
		"com.google.firebase.MESSAGING_EVENT",
		"com.google.firebase.provider.FirebaseInitProvider",
	]) {
		if (!manifest.includes(`"${component}"`)) throw new Error(`APK missing ${component}`);
	}
	const strings = new Map();
	for (const match of resources.matchAll(/resource \S+ string\/(\w+)\s+\(\) "([^"\n]+)"/gu))
		strings.set(match[1], match[2]);
	if (!expected) {
		if (strings.has("google_app_id")) throw new Error("APK uses an unverified Firebase configuration");
		return false;
	}
	for (const [key, value] of Object.entries(expected)) {
		if (strings.get(key) !== value) throw new Error(`APK missing or mismatched Firebase resource: ${key}`);
	}
	return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [, , aapt2, apk] = process.argv;
	const config = process.env.YONDER_FIREBASE_ANDROID_CONFIG;
	const dump = (kind, ...args) =>
		execFileSync(aapt2, ["dump", kind, apk, ...args], {
			encoding: "utf8",
			maxBuffer: 32 * 1024 * 1024,
		});
	const configured = verifyAndroidPush(
		dump("permissions"),
		dump("xmltree", "--file", "AndroidManifest.xml"),
		dump("resources"),
		config ? firebaseResources(readFileSync(config, "utf8")) : undefined,
	);
	const message = configured
		? "Android 权限和 FCM 客户端配置已通过 APK 校验，送达仍需设备验证。"
		: "缺少 YONDER_FIREBASE_ANDROID_CONFIG_BASE64，Android 仅支持应用内实时消息，未启用后台消息推送。";
	console.log(configured ? message : `::warning::${message}`);
	if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${message}\n`);
}
