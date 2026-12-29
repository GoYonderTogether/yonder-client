import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const appId = process.env.YONDER_WECHAT_APP_ID?.trim();
if (appId && !/^wx[0-9a-f]{16}$/.test(appId)) throw new Error("Invalid WeChat mobile AppID");

export function prepareWechatAndroid(android, root) {
	const main = join(android, "app/src/main");
	const gradle = join(android, "app/build.gradle.kts");
	const manifest = join(main, "AndroidManifest.xml");
	const java = join(main, "java/net/yonderbot/app");
	let build = readFileSync(gradle, "utf8")
		.replace(/^.*buildConfigField\("String", "WECHAT_APP_ID".*\n/gm, "")
		.replace(/^.*implementation\("com.tencent.mm.opensdk:wechat-sdk-android:.*\n/gm, "");
	let xml = readFileSync(manifest, "utf8")
		.replace(/^.*<queries><package android:name="com.tencent.mm" \/><\/queries>\n/gm, "")
		.replace(/^.*<activity android:name="\.wxapi\.WX(?:Pay)?EntryActivity".*\n/gm, "");
	const enabled = appId && build.includes('applicationId = "net.yonderbot.app"');
	if (enabled) {
		build = build
			.replace(
				"dependencies {",
				'dependencies {\n    implementation("com.tencent.mm.opensdk:wechat-sdk-android:6.8.44")',
			)
			.replace(
				"defaultConfig {",
				'defaultConfig {\n        buildConfigField("String", "WECHAT_APP_ID", ' +
					JSON.stringify(JSON.stringify(appId)) +
					")",
			);
		xml = xml
			.replace("<application", '<queries><package android:name="com.tencent.mm" /></queries>\n    <application')
			.replace(
				"</application>",
				'<activity android:name=".wxapi.WXEntryActivity" android:exported="true" android:theme="@android:style/Theme.Translucent.NoTitleBar" />\n        <activity android:name=".wxapi.WXPayEntryActivity" android:exported="true" android:theme="@android:style/Theme.Translucent.NoTitleBar" />\n    </application>',
			);
		if (!build.includes("WECHAT_APP_ID") || !build.includes("wechat-sdk-android") || !xml.includes("WXEntryActivity")) {
			throw new Error("Unexpected WeChat Android project layout");
		}
	}
	for (const name of ["YonderWechatPlugin.kt", "WXEntryActivity.kt"]) {
		if (enabled) copyFileSync(join(root, "android", name), join(java, name));
		else rmSync(join(java, name), { force: true });
	}
	writeFileSync(gradle, build);
	writeFileSync(manifest, xml);
}

const iosEnabled =
	appId && (process.env.IOS_BUNDLE_ID || process.env.BUNDLE_ID || "net.yonderbot.app") === "net.yonderbot.app";
export function prepareWechatIos(spec, apple, root) {
	const source = join(apple, "Sources/YonderWechat.mm");
	if (!iosEnabled) {
		rmSync(source, { force: true });
		return spec;
	}
	// Tencent's WechatOpenSDK-XCFramework 2.1.0 pod artifact. Never vendored in git.
	const archive = join(apple, "OpenSDK2.1.0.zip");
	if (!existsSync(archive)) {
		execFileSync("curl", [
			"-fsSL",
			"--retry",
			"2",
			"--remove-on-error",
			"-o",
			archive,
			"https://dldir1.qq.com/WechatWebDev/opensdk/XCFramework/OpenSDK2.1.0.zip",
		]);
	}
	if (
		createHash("sha256").update(readFileSync(archive)).digest("hex") !==
		"1f46ce001d14c9aaad598d6ebfd50ddb4113afa31e13a3fbf2366f0488ff1310"
	) {
		rmSync(archive);
		throw new Error("WeChat SDK checksum mismatch");
	}
	execFileSync("unzip", ["-oq", archive, "-d", apple]);
	copyFileSync(join(root, "apple/YonderWechat.mm"), source);
	return spec
		.replace(
			"      - path: Assets.xcassets",
			"      - path: Assets.xcassets\n      - path: WechatOpenSDK.xcframework/PrivacyInfo.xcprivacy",
		)
		.replace(
			"    dependencies:",
			`    dependencies:
      - framework: WechatOpenSDK.xcframework
        embed: false
      - sdk: libz.tbd
      - sdk: libsqlite3.tbd`,
		);
}

export function configureWechatIos(plist, entitlements) {
	if (!iosEnabled) return;
	const info = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", plist]));
	const replace = (path, key, value) => execFileSync("plutil", ["-replace", key, "-json", JSON.stringify(value), path]);
	replace(plist, "YonderWechatAppID", appId);
	replace(plist, "LSApplicationQueriesSchemes", [
		...new Set([...(info.LSApplicationQueriesSchemes ?? []), "weixinULAPI", "weixinURLParamsAPI"]),
	]);
	replace(plist, "CFBundleURLTypes", [
		...(info.CFBundleURLTypes ?? []).filter((entry) => entry.CFBundleURLName !== "wechat"),
		{ CFBundleURLName: "wechat", CFBundleURLSchemes: [appId] },
	]);
	const existing = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", entitlements]));
	const key = "com.apple.developer.associated-domains";
	replace(entitlements, key.replaceAll(".", "\\."), [...new Set([...(existing[key] ?? []), "applinks:yonderbot.net"])]);
}
