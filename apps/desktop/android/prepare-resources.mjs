import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function prepareAndroidResources(android, source) {
	const app = join(android, "app");
	copyFileSync(join(source, "work-database.pro"), join(app, "work-database.pro"));
	for (const file of [
		"YonderAndroidResourcesPlugin.kt",
		"AndroidImageOrientation.kt",
		"AndroidPhotoCopyUploader.kt",
		"AndroidResourceCalendar.kt",
		"AndroidResourceContacts.kt",
		"AndroidResourceData.kt",
		"AndroidResourceDevice.kt",
		"AndroidLocationSamples.kt",
		"AndroidResourceFiles.kt",
		"AndroidResourcePhotos.kt",
		"AndroidResourceWrite.kt",
	]) {
		copyFileSync(join(source, file), join(app, "src/main/java/net/yonderbot/app", file));
	}
	const gradle = join(app, "build.gradle.kts");
	let build = readFileSync(gradle, "utf8");
	if (!build.includes('implementation("androidx.work:work-runtime-ktx:')) {
		build = build.replace(
			"dependencies {",
			'dependencies {\n    implementation("androidx.work:work-runtime-ktx:2.9.1")',
		);
		writeFileSync(gradle, build);
	}
	const manifest = join(app, "src/main/AndroidManifest.xml");
	let xml = readFileSync(manifest, "utf8").replace(
		/\s*<!-- yonder-android-resources-start -->[\s\S]*?<!-- yonder-android-resources-end -->/gu,
		"",
	);
	const permissions = [
		"com.android.alarm.permission.SET_ALARM",
		"android.permission.PACKAGE_USAGE_STATS",
		"android.permission.READ_CALENDAR",
		"android.permission.WRITE_CALENDAR",
		"android.permission.READ_CONTACTS",
		"android.permission.WRITE_CONTACTS",
		"android.permission.ACCESS_COARSE_LOCATION",
		"android.permission.ACCESS_FINE_LOCATION",
		"android.permission.READ_MEDIA_IMAGES",
		"android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
		"android.permission.ACCESS_MEDIA_LOCATION",
		...(process.env.YONDER_ANDROID_SMS_READER === "1" ? ["android.permission.READ_SMS"] : []),
	];
	xml = xml.replace(
		"<application",
		[
			"<!-- yonder-android-resources-start -->",
			...permissions.map((permission) => `<uses-permission android:name="${permission}" />`),
			'<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
			"<!-- yonder-android-resources-end -->",
			"<application",
		].join("\n    "),
	);
	if (!xml.includes(".YonderResourceNotificationListener")) {
		xml = xml.replace(
			"</application>",
			`    <service
            android:name=".YonderResourceNotificationListener"
            android:label="@string/app_name"
            android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"
            android:exported="true">
            <intent-filter>
                <action android:name="android.service.notification.NotificationListenerService" />
            </intent-filter>
        </service>
    </application>`,
		);
	}
	writeFileSync(manifest, xml);
}
