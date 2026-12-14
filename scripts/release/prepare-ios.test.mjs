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
		assert.deepEqual(backgroundModes(), ["audio", "remote-notification"]);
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
		assert.deepEqual(backgroundModes(), ["remote-notification", "audio"]);
		const prepared = readFileSync(join(apple, "yonder-desktop.xcodeproj/project.pbxproj"), "utf8");
		for (const flag of ["CoreML", "Accelerate", "Network", "-lc++"]) {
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
			"apps/desktop/apple/RecordingWidget",
			"apps/web/src/features/shared/bot-portraits/classic.9cc9461519bfa928.png",
			"plugins/meeting-recorder/ios/Sources/RecordingActivityAttributes.swift",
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
		const run = (style) =>
			execFileSync(process.execPath, [join(desktop, "prepare-ios.mjs")], {
				env: {
					...process.env,
					IOS_SIGNING_STYLE: style,
					IOS_BUNDLE_ID: "net.test.preview",
					IOS_PROFILE_NAME: "Fixture App",
					IOS_RECORDING_PROFILE_NAME: "Fixture Widget",
					BUILD_NUMBER: "127",
					MARKETING_VERSION: "1.2.7",
					YONDER_IOS_PUSH: "0",
				},
			});
		const get = (file, key) =>
			execFileSync("/usr/bin/plutil", ["-extract", key, "raw", file], { encoding: "utf8" }).trim();
		run("development");
		assert.equal(get(plist, "NSSupportsLiveActivities"), "true");
		assert.equal(get(plist, "CFBundleURLTypes.0.CFBundleURLSchemes.0"), "net.test.preview.recording");
		assert.equal(get(join(apple, "RecordingWidget/Info.plist"), "CFBundleVersion"), "127");
		assert.match(readFileSync(project, "utf8"), /RecordingWidget.appex in Embed/);
		assert.match(readFileSync(project, "utf8"), /RecordingBot.png in Resources/);
		run("distribution");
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
