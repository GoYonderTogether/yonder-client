import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function firebaseResources(json) {
	// Do not pass JSON parser errors (which quote the input) through to CI.
	let config;
	try {
		config = JSON.parse(json);
	} catch {
		throw new Error("Invalid Firebase Android configuration");
	}
	const client = Array.isArray(config?.client)
		? config.client.find((item) => item?.client_info?.android_client_info?.package_name === "net.yonderbot.app")
		: null;
	const project = config?.project_info;
	const appId = client?.client_info?.mobilesdk_app_id;
	const apiKey = client?.api_key?.[0]?.current_key;
	const sender = project?.project_number;
	if (
		typeof sender !== "string" ||
		!/^\d+$/u.test(sender) ||
		typeof appId !== "string" ||
		!appId.startsWith(`1:${sender}:android:`) ||
		!/^1:\d+:android:[a-f0-9]+$/iu.test(appId) ||
		typeof project?.project_id !== "string" ||
		!project.project_id.trim() ||
		typeof apiKey !== "string" ||
		!/^A[\w-]{38}$/u.test(apiKey)
	)
		throw new Error("Expected Firebase Android client configuration for net.yonderbot.app");
	return { google_app_id: appId, project_id: project.project_id, gcm_defaultSenderId: sender, google_api_key: apiKey };
}

export function prepareAndroidNotifications(android, source) {
	const app = join(android, "app");
	const firebaseConfig = join(app, "google-services.json");
	const config = process.env.YONDER_FIREBASE_ANDROID_CONFIG || firebaseConfig;
	if (process.env.YONDER_FIREBASE_ANDROID_CONFIG || existsSync(config)) {
		firebaseResources(readFileSync(config, "utf8"));
		if (config !== firebaseConfig) copyFileSync(config, firebaseConfig);
	}

	const gradle = join(app, "build.gradle.kts");
	let build = readFileSync(gradle, "utf8");
	if (!build.includes('implementation("com.google.firebase:firebase-messaging:')) {
		build = build.replace(
			"dependencies {",
			'dependencies {\n    implementation("com.google.firebase:firebase-messaging:25.0.2")',
		);
	}
	if (existsSync(firebaseConfig) && !build.includes('id("com.google.gms.google-services")')) {
		build = build.replace("plugins {", 'plugins {\n    id("com.google.gms.google-services") version "4.4.4"');
	}
	writeFileSync(gradle, build);

	const manifest = join(app, "src/main/AndroidManifest.xml");
	let xml = readFileSync(manifest, "utf8");
	if (!xml.includes("android.permission.POST_NOTIFICATIONS")) {
		xml = xml.replace(
			"<application",
			'<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\n    <application',
		);
	}
	if (!xml.includes(".YonderFirebaseMessagingService")) {
		xml = xml.replace(
			"</application>",
			`    <meta-data android:name="firebase_messaging_auto_init_enabled" android:value="false" />
        <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="messages-v2" />
        <service android:name=".YonderFirebaseMessagingService" android:exported="false">
            <intent-filter>
                <action android:name="com.google.firebase.MESSAGING_EVENT" />
            </intent-filter>
        </service>
    </application>`,
		);
	}
	writeFileSync(manifest, xml);
	copyFileSync(
		join(source, "YonderNotificationsPlugin.kt"),
		join(app, "src/main/java/net/yonderbot/app/YonderNotificationsPlugin.kt"),
	);
	// A build without the bundled channel sound keeps the system default sound.
	const sound = join(source, "../../web/public/sounds/message.wav");
	if (existsSync(sound)) {
		const raw = join(app, "src/main/res/raw");
		mkdirSync(raw, { recursive: true });
		copyFileSync(sound, join(raw, "message.wav"));
	}
}
