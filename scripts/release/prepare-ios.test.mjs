import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("iOS preparation writes export compliance and background modes", { skip: process.platform !== "darwin" }, () => {
	const root = mkdtempSync(join(tmpdir(), "yonder-ios-"));
	try {
		const desktop = join(root, "apps/desktop");
		const apple = join(desktop, "src-tauri/gen/apple");
		mkdirSync(join(apple, "yonder-desktop.xcodeproj"), { recursive: true });
		mkdirSync(join(apple, "yonder-desktop_iOS"), { recursive: true });
		cpSync(resolve("apps/desktop/prepare-ios.mjs"), join(desktop, "prepare-ios.mjs"));
		cpSync(resolve("apps/desktop/src-tauri/tauri.conf.json"), join(desktop, "src-tauri/tauri.conf.json"));
		cpSync(resolve("apps/desktop/prepare-wechat.mjs"), join(desktop, "prepare-wechat.mjs"));
		writeFileSync(
			join(apple, "yonder-desktop.xcodeproj/project.pbxproj"),
			'INFOPLIST_FILE = "yonder-desktop_iOS/Info.plist"; DEVELOPMENT_TEAM = team;\nOTHER_LDFLAGS = ("$(inherited)", "-framework", "UserNotifications");',
		);
		const plist = join(apple, "yonder-desktop_iOS/Info.plist");
		writeFileSync(plist, '<?xml version="1.0"?><plist version="1.0"><dict/></plist>');
		const run = () => execFileSync(process.execPath, [join(desktop, "prepare-ios.mjs")]);
		const value = () =>
			execFileSync("/usr/bin/plutil", ["-extract", "ITSAppUsesNonExemptEncryption", "raw", plist], {
				encoding: "utf8",
			}).trim();
		run();
		assert.equal(value(), "false");
		const scene = JSON.parse(
			execFileSync("/usr/bin/plutil", ["-extract", "UIApplicationSceneManifest", "json", "-o", "-", plist], {
				encoding: "utf8",
			}),
		);
		assert.equal(scene.UIApplicationSupportsMultipleScenes, false);
		assert.equal(
			scene.UISceneConfigurations.UIWindowSceneSessionRoleApplication[0].UISceneDelegateClassName,
			"TaoSceneDelegate",
		);
		assert.match(
			execFileSync("/usr/bin/plutil", ["-extract", "NSCameraUsageDescription", "raw", plist], { encoding: "utf8" }),
			/Scan QR/,
		);
		const backgroundModes = () =>
			JSON.parse(
				execFileSync("/usr/bin/plutil", ["-extract", "UIBackgroundModes", "json", "-o", "-", plist], {
					encoding: "utf8",
				}),
			);
		assert.deepEqual(backgroundModes(), ["audio", "remote-notification", "fetch", "processing"]);
		const bgTaskIds = JSON.parse(
			execFileSync("/usr/bin/plutil", ["-extract", "BGTaskSchedulerPermittedIdentifiers", "json", "-o", "-", plist], {
				encoding: "utf8",
			}),
		);
		assert.deepEqual(bgTaskIds, ["net.yonderbot.app.photo-sync.refresh", "net.yonderbot.app.photo-sync.processing"]);
		execFileSync("/usr/bin/plutil", [
			"-replace",
			"UIBackgroundModes",
			"-json",
			'["remote-notification","audio"]',
			plist,
		]);
		execFileSync("/usr/bin/plutil", ["-replace", "ITSAppUsesNonExemptEncryption", "-bool", "true", plist]);
		run();
		assert.equal(value(), "false");
		assert.deepEqual(backgroundModes(), ["remote-notification", "audio", "fetch", "processing"]);
		const prepared = readFileSync(join(apple, "yonder-desktop.xcodeproj/project.pbxproj"), "utf8");
		for (const flag of [
			"CoreML",
			"Accelerate",
			"Network",
			"BackgroundTasks",
			"Intents",
			"PhotosUI",
			"AVKit",
			"QuickLook",
			"MapKit",
			"-lc++",
		]) {
			assert.equal(prepared.split(`"${flag}"`).length - 1, 1, flag);
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("recording widget uses its own bundle, tap URL, version and profile", {
	skip: process.platform !== "darwin" || spawnSync("xcodegen", ["--version"]).error?.code === "ENOENT",
}, () => {
	const root = mkdtempSync(join(tmpdir(), "yonder-widget-"));
	try {
		const desktop = join(root, "apps/desktop");
		const apple = join(desktop, "src-tauri/gen/apple");
		const project = join(apple, "yonder-desktop.xcodeproj/project.pbxproj");
		const plist = join(apple, "yonder-desktop_iOS/Info.plist");
		mkdirSync(join(apple, "yonder-desktop.xcodeproj"), { recursive: true });
		mkdirSync(join(apple, "yonder-desktop_iOS"), { recursive: true });
		writeFileSync(project, "");
		for (const file of [
			"apps/desktop/prepare-ios.mjs",
			"apps/desktop/src-tauri/tauri.conf.json",
			"apps/desktop/prepare-wechat.mjs",
			"apps/desktop/apple/RecordingWidget",
			"apps/desktop/apple/ShareExtension",
			"apps/desktop/apple/ShareDelivery",
			"apps/desktop/apple/NotificationService",
			"brand/assets/png/yonder-tile-ink-1024.png",
			"plugins/meeting-recorder/ios/Sources/RecordingActivityAttributes.swift",
			"plugins/background-tasks/ios/Sources/TransferActivityAttributes.swift",
		])
			cpSync(resolve(file), join(root, file), { recursive: true });
		writeFileSync(
			join(apple, "project.yml"),
			`name: yonder-desktop
targets:
  yonder-desktop_iOS:
    type: application
    platform: iOS
    settings:
      base:
        PRODUCT_BUNDLE_IDENTIFIER: net.test.app
        CODE_SIGN_IDENTITY: "iPhone Developer"
    info:
      path: yonder-desktop_iOS/Info.plist
    entitlements:
      path: yonder-desktop_iOS/yonder-desktop_iOS.entitlements
    dependencies:
      - framework: libapp.a
        embed: false
`,
		);
		const run = (style, build = "127", version = "1.2.7", notification = "", share = "") =>
			execFileSync(process.execPath, [join(desktop, "prepare-ios.mjs")], {
				env: {
					...process.env,
					IOS_SIGNING_STYLE: style,
					IOS_APP_NAME: style === "development" ? "小未体验" : "Old name",
					IOS_BUNDLE_ID: "net.test.preview",
					IOS_PROFILE_NAME: "Fixture App",
					IOS_RECORDING_PROFILE_NAME: "Fixture Widget",
					IOS_NOTIFICATION_PROFILE_NAME: notification,
					IOS_SHARE_PROFILE_NAME: share,
					BUILD_NUMBER: build,
					MARKETING_VERSION: version,
					YONDER_IOS_PUSH: "1",
				},
			});
		const get = (file, key) =>
			execFileSync("/usr/bin/plutil", ["-extract", key, "raw", file], { encoding: "utf8" }).trim();
		run("development");
		const share = join(apple, "ShareExtension/Info.plist");
		const shareKeys = join(apple, "ShareExtension/ShareExtension.entitlements");
		for (const file of [plist, share, join(apple, "RecordingWidget/Info.plist")]) {
			assert.equal(get(file, "CFBundleDisplayName"), "小未体验");
		}
		assert.equal(get(share, "NSExtension.NSExtensionPointIdentifier"), "com.apple.share-services");
		assert.equal(get(share, "NSExtension.NSExtensionAttributes.IntentsSupported.0"), "INSendMessageIntent");
		assert.equal(
			get(
				share,
				"NSExtension.NSExtensionAttributes.NSExtensionActivationRule.NSExtensionActivationSupportsFileWithMaxCount",
			),
			"10",
		);
		assert.equal(get(share, "YonderShareGroup"), "group.net.test.preview.share");
		assert.equal(get(plist, "YonderShareGroup"), get(share, "YonderShareGroup"));
		assert.equal(get(shareKeys, "keychain-access-groups.0"), get(plist, "YonderShareKeychainGroup"));
		assert.match(readFileSync(project, "utf8"), /ShareExtension.appex in Embed/);
		const sourcePhases = readFileSync(project, "utf8")
			.split("/* Begin PBXSourcesBuildPhase section */")[1]
			.split("/* End PBXSourcesBuildPhase section */")[0];
		assert.equal(sourcePhases.match(/ShareDelivery.swift in Sources/g)?.length, 2);
		assert.equal(sourcePhases.match(/ShareViewController.swift in Sources/g)?.length, 1);
		assert.equal(get(plist, "NSSupportsLiveActivities"), "true");
		assert.equal(get(plist, "CFBundleURLTypes.0.CFBundleURLSchemes.0"), "net.test.preview.recording");
		assert.equal(get(join(apple, "RecordingWidget/Info.plist"), "CFBundleVersion"), "127");
		assert.match(readFileSync(project, "utf8"), /RecordingWidget.appex in Embed/);
		assert.match(readFileSync(project, "utf8"), /RecordingBot.png in Resources/);
		assert.deepEqual(
			readFileSync(join(apple, "RecordingBot.png")),
			readFileSync(resolve("brand/assets/png/yonder-tile-ink-1024.png")),
		);
		const spec = readFileSync(join(apple, "project-yonder.yml"), "utf8");
		const script = spec.split("script: |\n")[1].split("\n    dependencies:")[0];
		const mac = resolve("apps/desktop/src-tauri/Info.plist");
		const filtered = join(root, "Yonder-iOS.plist");
		const desktopKeys = [
			"NSAccessibilityUsageDescription",
			"NSAppleEventsUsageDescription",
			"NSAppDataUsageDescription",
			"NSScreenCaptureUsageDescription",
		];
		execFileSync("/bin/sh", ["-c", script], {
			env: { ...process.env, SCRIPT_INPUT_FILE_0: mac, SCRIPT_OUTPUT_FILE_0: filtered },
		});
		for (const key of desktopKeys) {
			assert.ok(get(mac, key));
			assert.doesNotMatch(readFileSync(filtered, "utf8"), new RegExp(key));
		}
		assert.equal(get(filtered, "NSContactsUsageDescription"), get(mac, "NSContactsUsageDescription"));
		assert.match(readFileSync(project, "utf8"), /INFOPLIST_FILE = "\$\(DERIVED_FILE_DIR\)\/Yonder-iOS.plist"/);

		for (const [style, build] of [
			["development", ""],
			["distribution", "26121402"],
			["distribution", "26121402.1"],
		]) {
			const version = "0.3.26121402";
			run(style, build, version);
			for (const file of [plist, join(apple, "RecordingWidget/Info.plist")]) {
				assert.equal(get(file, "CFBundleShortVersionString"), version);
				assert.equal(get(file, "CFBundleVersion"), build || version);
			}
		}
		assert.doesNotMatch(readFileSync(project, "utf8"), /NotificationService.appex/);
		run("distribution", "127", "1.2.7", "Fixture Notifications", "Fixture Share");
		assert.equal(get(share, "CFBundleVersion"), "127");
		assert.match(readFileSync(project, "utf8"), /PROVISIONING_PROFILE_SPECIFIER = "Fixture Share";/);
		const withNotifications = readFileSync(project, "utf8");
		assert.match(withNotifications, /NotificationService.appex in Embed/);
		assert.equal(get(plist, "NSUserActivityTypes.0"), "INSendMessageIntent");
		const hostEntitlements = join(apple, "yonder-desktop_iOS/yonder-desktop_iOS.entitlements");
		assert.equal(get(hostEntitlements, "com\\.apple\\.developer\\.usernotifications\\.communication"), "true");
		const service = join(apple, "NotificationService/Info.plist");
		for (const file of [plist, share, service, join(apple, "RecordingWidget/Info.plist")]) {
			assert.equal(get(file, "CFBundleDisplayName"), "小未");
		}
		assert.equal(get(service, "NSExtension.NSExtensionPointIdentifier"), "com.apple.usernotifications.service");
		assert.equal(get(service, "CFBundleVersion"), "127");
		const blocks = withNotifications
			.match(/buildSettings = \{[^}]*\};/g)
			.filter((block) => block.includes("net.test.preview.notifications;"));
		assert.equal(blocks.length, 2);
		for (const block of blocks) assert.match(block, /PROVISIONING_PROFILE_SPECIFIER = "Fixture Notifications";/);
		run("distribution");
		assert.doesNotMatch(readFileSync(project, "utf8"), /ShareExtension.appex/);
		assert.doesNotMatch(readFileSync(project, "utf8"), /NotificationService.appex/);
		assert.doesNotMatch(readFileSync(hostEntitlements, "utf8"), /usernotifications.communication/);
		const settings = readFileSync(project, "utf8").match(/buildSettings = \{[^}]*\};/g);
		const extension = settings.filter((block) => block.includes("net.test.preview.recording;"));
		assert.equal(extension.length, 2);
		for (const block of extension) assert.match(block, /PROVISIONING_PROFILE_SPECIFIER = "Fixture Widget";/);
		assert.equal(
			settings.filter((block) => block.includes('PROVISIONING_PROFILE_SPECIFIER = "Fixture App";')).length,
			2,
		);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("native share delivery checks the recipient and retries with a stable nonce", {
	skip: process.platform !== "darwin",
}, () => {
	const root = mkdtempSync(join(tmpdir(), "yonder-share-"));
	try {
		const binary = join(root, "check");
		execFileSync("swiftc", [
			"-O",
			"-Xlinker",
			"-dead_strip",
			"apps/desktop/apple/ShareDelivery/ShareDelivery.swift",
			"apps/desktop/apple/tests/ShareDeliveryCheck.swift",
			"-o",
			binary,
		]);
		assert.match(execFileSync(binary, [], { encoding: "utf8" }), /^PASS recipient selection,/m);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
