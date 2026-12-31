// 重放 `tauri ios init` 之后需要补在生成工程上的设置（按仓库的既有做法：生成目录不入库，
// 每次 init 之后由这里补回来）。桌面 / 移动两处入口共用这一份：
//   node apps/desktop/prepare-ios.mjs
//
// 做三件事，全部幂等：
//   1. App 图标：App Store 拒绝带 alpha 的 1024 图标（上传报 90717）。这里用
//      scripts/flatten-icon.swift 铺白底并去除 alpha，再重新生成整套尺寸。
//   2. 签名：写 DEVELOPMENT_TEAM / CODE_SIGN_STYLE=Manual / PROVISIONING_PROFILE_SPECIFIER，
//      并把 CODE_SIGN_IDENTITY 从 "iPhone Developer" 换成 "iPhone Distribution"
//      （前者只匹配开发证书，分发构建会报 No signing certificate）。
//   3. 团队 ID 与 profile 名可用环境变量覆盖（CI 用 secrets）：IOS_TEAM_ID / IOS_PROFILE_NAME。
//
// 真机调试装的是开发构建，签名方式和发版相反：Xcode 自动管理签名、用开发证书和
// "iOS Team Provisioning Profile"，profile 里必须包含这台机器的 UDID。
//   IOS_SIGNING_STYLE=development node apps/desktop/prepare-ios.mjs
// 不设这个变量时行为不变（Manual + 分发证书 + App Store profile），CI 走的就是这条路。
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { configureWechatIos, prepareWechatIos } from "./prepare-wechat.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const apple = resolve(root, "src-tauri/gen/apple");
const projectFile = join(apple, "yonder-desktop.xcodeproj/project.pbxproj");
const infoPlist = join(apple, "yonder-desktop_iOS/Info.plist");
const entitlements = join(apple, "yonder-desktop_iOS/yonder-desktop_iOS.entitlements");
const iconSet = join(apple, "Assets.xcassets/AppIcon.appiconset");
const brandIcon = resolve(root, "../../brand/assets/png/yonder-tile-ink-1024.png");
const flutter = join(root, "scripts/flatten-icon.swift");

const tauri = JSON.parse(readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8"));
const appName =
	(process.env.IOS_SIGNING_STYLE === "development" && process.env.IOS_APP_NAME?.trim()) || tauri.productName;
const team = process.env.IOS_TEAM_ID ?? "D4UZU32UN9";
const profile = process.env.IOS_PROFILE_NAME ?? "Yonder App Store";
const shareProfile = process.env.IOS_SHARE_PROFILE_NAME?.trim();
const shareEnabled = process.env.IOS_SIGNING_STYLE === "development" || Boolean(shareProfile);
const notificationProfile = process.env.IOS_NOTIFICATION_PROFILE_NAME?.trim();
const notificationService =
	process.env.IOS_SIGNING_STYLE === "development"
		? process.env.YONDER_IOS_NOTIFICATION_SERVICE === "1"
		: Boolean(
				notificationProfile && process.env.YONDER_IOS_PUSH === "1" && process.env.IOS_RECORDING_PROFILE_NAME?.trim(),
			);

if (!existsSync(apple) || !existsSync(projectFile)) {
	console.error(`prepare-ios: run \`tauri ios init\` first (${apple} is missing)`);
	process.exit(1);
}

/** 1. 图标：铺白底、去掉 alpha，再按 Contents.json 的尺寸重出整套。 */
function applyIcons() {
	if (!existsSync(iconSet) || !existsSync(brandIcon) || !existsSync(flutter)) {
		console.log("prepare-ios: icon sources missing; icons left as generated");
		return;
	}
	const binary = join(apple, ".flatten-icon");
	if (!existsSync(binary)) execFileSync("swiftc", ["-O", flutter, "-o", binary], { stdio: "inherit" });
	const opaque = join(apple, ".icon-opaque.png");
	execFileSync(binary, [brandIcon, opaque], { stdio: "inherit" });
	const contents = JSON.parse(readFileSync(join(iconSet, "Contents.json"), "utf8"));
	for (const image of contents.images) {
		if (!image.filename) continue;
		const points = Number.parseFloat(String(image.size).split("x")[0]);
		const scale = Number.parseInt(String(image.scale).replace("x", ""), 10);
		const pixels = String(Math.round(points * scale));
		execFileSync("sips", ["-z", pixels, pixels, opaque, "--out", join(iconSet, image.filename)], {
			stdio: "ignore",
		});
	}
	console.log("prepare-ios: app icons flattened (no alpha channel)");
}

/** 2. 签名设置；3. 团队与 profile 从环境变量取。 */
function applySigning() {
	let source = readFileSync(projectFile, "utf8");
	if (source.includes("DEVELOPMENT_TEAM")) {
		console.log("prepare-ios: signing settings already present");
		return;
	}
	if (!source.includes('CODE_SIGN_IDENTITY = "iPhone Developer";')) {
		console.error('prepare-ios: unexpected project layout (no CODE_SIGN_IDENTITY = "iPhone Developer")');
		process.exit(1);
	}
	// 开发构建交给 Xcode 自动管理：不写 PROVISIONING_PROFILE_SPECIFIER，由 Xcode 挑这台机器
	// UDID 对应的 "iOS Team Provisioning Profile"，过期或加新设备时自己重新签发。
	const development = process.env.IOS_SIGNING_STYLE === "development";
	const settings = development
		? ['CODE_SIGN_IDENTITY = "Apple Development";', `DEVELOPMENT_TEAM = ${team};`, "CODE_SIGN_STYLE = Automatic;"]
		: [
				'CODE_SIGN_IDENTITY = "iPhone Distribution";',
				`DEVELOPMENT_TEAM = ${team};`,
				"CODE_SIGN_STYLE = Manual;",
				`PROVISIONING_PROFILE_SPECIFIER = "${profile}";`,
			];
	source = source.replace(/CODE_SIGN_IDENTITY = "iPhone Developer";/g, settings.join("\n\t\t\t\t"));
	if (!development) {
		source = source.replace(/buildSettings = \{[^}]*\};/g, (block) => {
			const extensionProfile = block.includes(".recording;")
				? process.env.IOS_RECORDING_PROFILE_NAME?.trim()
				: block.includes(".share;")
					? shareProfile
					: block.includes(".notifications;")
						? notificationProfile
						: undefined;
			return extensionProfile
				? block.replace(
						/PROVISIONING_PROFILE_SPECIFIER = [^;]+;/,
						`PROVISIONING_PROFILE_SPECIFIER = ${JSON.stringify(extensionProfile)};`,
					)
				: block;
		});
	}
	writeFileSync(projectFile, source);
	console.log(
		development
			? `prepare-ios: signing wired to team ${team}, automatic (development builds)`
			: `prepare-ios: signing wired to team ${team}, profile "${profile}"`,
	);
}

function applyExportCompliance() {
	// Standard HTTPS/TLS does not require non-exempt encryption documentation.
	try {
		execFileSync("/usr/bin/plutil", ["-replace", "ITSAppUsesNonExemptEncryption", "-bool", "false", infoPlist], {
			stdio: "ignore",
		});
	} catch {
		execFileSync("/usr/bin/plutil", ["-insert", "ITSAppUsesNonExemptEncryption", "-bool", "false", infoPlist]);
	}
}

function applyAppleFrameworks() {
	const project = readFileSync(projectFile, "utf8");
	const frameworks = [
		...[
			"UserNotifications",
			"EventKit",
			"Photos",
			"PhotosUI",
			"AVKit",
			"QuickLook",
			"Vision",
			"CoreLocation",
			"MapKit",
			"MediaPlayer",
			"Contacts",
			"CoreML",
			"Accelerate",
			"Network",
			"BackgroundTasks",
			"Intents",
		].map((name) => ["-framework", name]),
		// AlarmKit is available from iOS 26. The app still launches on older versions.
		["-weak_framework", "AlarmKit"],
		["-weak_framework", "ActivityKit"],
	];
	const linkFlags = (entries) => entries.map(([flag, name]) => `"${flag}", "${name}"`).join(", ");
	const flags = linkFlags(frameworks);
	const linked = project.includes('"UserNotifications"')
		? project.replace(/OTHER_LDFLAGS = \((.*)\);/g, (setting, existing) => {
				if (!existing.includes('"UserNotifications"')) return setting;
				const missing = frameworks.filter(([, framework]) => !existing.includes(`"${framework}"`));
				if (!missing.length) return setting;
				return `OTHER_LDFLAGS = (${existing}, ${linkFlags(missing)});`;
			})
		: project.replace(
				/^([\t ]*)CODE_SIGN_ENTITLEMENTS =/gm,
				(_line, indent) => `${indent}OTHER_LDFLAGS = ("$(inherited)", ${flags});\n${indent}CODE_SIGN_ENTITLEMENTS =`,
			);
	// libapp.a contains the statically linked C++ speech runtime.
	const withCpp = linked.replace(/OTHER_LDFLAGS = \((.*)\);/g, (setting, existing) =>
		existing.includes('"CoreML"') && !existing.includes('"-lc++"')
			? `OTHER_LDFLAGS = (${existing}, "-lc++");`
			: setting,
	);
	if (withCpp !== project) writeFileSync(projectFile, withCpp);
}

function applyNotifications() {
	const development = process.env.IOS_SIGNING_STYLE === "development";
	const customBundleId = Boolean(process.env.IOS_BUNDLE_ID?.trim());
	// Keep the existing release profile usable until it is renewed with the Push capability.
	// Side-by-side preview bundle IDs omit Push by default so automatic signing succeeds without extra portal setup.
	const push = process.env.YONDER_IOS_PUSH ?? (development && !customBundleId ? "1" : "0");
	if (push === "1") {
		execFileSync("/usr/bin/plutil", [
			"-replace",
			"aps-environment",
			"-string",
			development ? "development" : "production",
			entitlements,
		]);
		execFileSync("/usr/bin/plutil", [
			"-replace",
			"YonderPushEnvironment",
			"-string",
			development ? "sandbox" : "production",
			infoPlist,
		]);
	} else {
		for (const [key, path] of [
			["aps-environment", entitlements],
			["YonderPushEnvironment", infoPlist],
		]) {
			// A freshly generated project has neither key, and plutil exits 1 when asked to remove a missing one.
			try {
				execFileSync("/usr/bin/plutil", ["-extract", key, "raw", path], { stdio: "ignore" });
			} catch {
				continue;
			}
			execFileSync("/usr/bin/plutil", ["-remove", key, path], { stdio: "ignore" });
		}
	}
}

function applySharedKeychainAndIdentity() {
	const development = process.env.IOS_SIGNING_STYLE === "development";
	const sharedGroup = `${team}.net.yonderbot.shared`;
	if (shareEnabled) {
		const shareKey = execFileSync("/usr/bin/plutil", ["-extract", "YonderShareKeychainGroup", "raw", infoPlist], {
			encoding: "utf8",
		}).trim();
		execFileSync("/usr/bin/plutil", [
			"-replace",
			"keychain-access-groups",
			"-json",
			JSON.stringify([
				...(development ? ["$(AppIdentifierPrefix)net.yonderbot.shared"] : []),
				"$(AppIdentifierPrefix)$(CFBundleIdentifier)",
				shareKey,
			]),
			entitlements,
		]);
	}
	if (development) {
		execFileSync("/usr/bin/plutil", ["-replace", "YonderSharedKeychainGroup", "-string", sharedGroup, infoPlist]);
		// Allow local LAN HTTP endpoints (e.g. http://192.168.x.x:5174) in development preview builds only.
		execFileSync("/usr/bin/plutil", [
			"-replace",
			"NSAppTransportSecurity",
			"-json",
			JSON.stringify({ NSAllowsLocalNetworking: true }),
			infoPlist,
		]);
	}
	const bundleId = process.env.IOS_BUNDLE_ID?.trim() || (development ? "net.yonderbot.app" : "");
	if (bundleId) {
		const project = readFileSync(projectFile, "utf8");
		const updated = project.replace(/PRODUCT_BUNDLE_IDENTIFIER = [^;]+;/g, (setting) =>
			setting.endsWith(".recording;") || setting.endsWith(".notifications;") || setting.endsWith(".share;")
				? setting
				: `PRODUCT_BUNDLE_IDENTIFIER = ${bundleId};`,
		);
		if (updated !== project) writeFileSync(projectFile, updated);
		console.log(`prepare-ios: bundle id -> ${bundleId}`);
	}
	execFileSync("/usr/bin/plutil", ["-replace", "CFBundleDisplayName", "-string", appName, infoPlist]);
	console.log(`prepare-ios: display name -> ${appName}`);
}

// Tauri merges Info.plist (also required by macOS debug builds) into Info.ios.plist
// *after* this script runs. Keep the original input and filter only the host build copy.
const privacyStep = `    preBuildScripts:
      - name: Prepare iOS permissions
        inputFiles: ["$(SRCROOT)/yonder-desktop_iOS/Info.plist"]
        outputFiles: ["$(DERIVED_FILE_DIR)/Yonder-iOS.plist"]
        script: |
          set -eu
          cp "$SCRIPT_INPUT_FILE_0" "$SCRIPT_OUTPUT_FILE_0"
          for key in NSAccessibilityUsageDescription NSAppleEventsUsageDescription NSAppDataUsageDescription NSScreenCaptureUsageDescription; do
            if plutil -extract "$key" raw "$SCRIPT_OUTPUT_FILE_0" >/dev/null 2>&1; then
              plutil -remove "$key" "$SCRIPT_OUTPUT_FILE_0"
            fi
          done`;

function generateProject(spec, version, build) {
	spec = prepareWechatIos(spec, apple, root);
	const path = join(apple, "project-yonder.yml");
	const prepared = spec.includes("    preBuildScripts:")
		? spec.replace("    preBuildScripts:", privacyStep)
		: spec.replace("    dependencies:", `${privacyStep}\n    dependencies:`);
	writeFileSync(path, prepared);
	execFileSync("xcodegen", ["generate", "--spec", path], { cwd: apple, stdio: "inherit" });
	const project = readFileSync(projectFile, "utf8");
	const filtered = project.replace(
		/INFOPLIST_FILE = "?yonder-desktop_iOS\/Info\.plist"?;/g,
		'INFOPLIST_FILE = "$(DERIVED_FILE_DIR)/Yonder-iOS.plist";',
	);
	if (filtered === project) throw new Error("prepare-ios: missing host plist");
	writeFileSync(projectFile, filtered);
	// The generated project.yml can outlive several releases. Tauri may rewrite
	// either target, so initialize the host to the exact same values as the extension.
	for (const [key, value] of [
		["CFBundleShortVersionString", version],
		["CFBundleVersion", build],
	]) {
		execFileSync("/usr/bin/plutil", ["-replace", key, "-string", value, infoPlist]);
	}
}

function prepareProject() {
	const development = process.env.IOS_SIGNING_STYLE === "development";
	const widgetProfile = process.env.IOS_RECORDING_PROFILE_NAME?.trim();
	const specPath = join(apple, "project.yml");
	if (!existsSync(specPath)) return;
	const version = process.env.MARKETING_VERSION || tauri.version;
	// Tauri defaults to its complete version locally. CI sets BUILD_NUMBER and bundle.iOS.bundleVersion together.
	const build = process.env.BUILD_NUMBER || version;
	if (!development && !widgetProfile) {
		if (shareEnabled) throw new Error("Share extension requires recording profile");
		if (process.env.BUNDLE_ID === "net.yonderbot.app") throw new Error("Recording widget profile required");
		generateProject(readFileSync(specPath, "utf8"), version, build);
		return;
	}
	const bundleId = process.env.IOS_BUNDLE_ID?.trim() || process.env.BUNDLE_ID || "net.yonderbot.app";
	const widgetId = `${bundleId}.recording`;
	const spec = readFileSync(specPath, "utf8");
	const dependencies = "    dependencies:\n      - framework: libapp.a";
	if (!spec.includes(dependencies)) throw new Error("prepare-ios: missing Tauri app dependencies");
	let widgetSpec = spec.replace(
		dependencies,
		"    dependencies:\n      - target: RecordingWidget\n      - framework: libapp.a",
	);

	const shareGroup = `group.${bundleId}.share`;
	const keychainGroup = `${team}.${bundleId}.share-auth`;
	if (shareEnabled) {
		const host = "  yonder-desktop_iOS:\n";
		if (!widgetSpec.includes(host)) throw new Error("prepare-ios: missing app target");
		const hostSource = "      - path: ../../../apple/ShareDelivery";
		const hostBase = widgetSpec.indexOf("      base:\n", widgetSpec.indexOf(host));
		if (hostBase < 0) throw new Error("prepare-ios: missing app build settings");
		const flags = hostBase + "      base:\n".length;
		widgetSpec =
			widgetSpec.slice(0, flags) +
			'        SWIFT_ACTIVE_COMPILATION_CONDITIONS: "$(inherited) YONDER_SHARE_HOST"\n' +
			widgetSpec.slice(flags);
		const sourceStart = widgetSpec.indexOf("    sources:\n", widgetSpec.indexOf(host));
		const position = sourceStart < 0 ? widgetSpec.indexOf(host) + host.length : sourceStart + "    sources:\n".length;
		widgetSpec =
			widgetSpec.slice(0, position) +
			(sourceStart < 0 ? "    sources:\n" : "") +
			hostSource +
			"\n" +
			widgetSpec.slice(position);
		widgetSpec = widgetSpec.replace(
			"      - target: RecordingWidget",
			"      - target: RecordingWidget\n      - target: ShareExtension",
		);
		widgetSpec += `
  ShareExtension:
    type: app-extension
    platform: iOS
    deploymentTarget: "15.0"
    sources:
      - path: ../../../apple/ShareExtension
      - path: ../../../apple/ShareDelivery
    settings:
      base:
        CODE_SIGN_IDENTITY: "iPhone Developer"
        PRODUCT_BUNDLE_IDENTIFIER: ${JSON.stringify(`${bundleId}.share`)}
        SKIP_INSTALL: YES
        SWIFT_VERSION: "5.0"
        APPLICATION_EXTENSION_API_ONLY: YES
    entitlements:
      path: ShareExtension/ShareExtension.entitlements
      properties:
        keychain-access-groups: [${JSON.stringify(keychainGroup)}]
        com.apple.security.application-groups: [${JSON.stringify(shareGroup)}]
    info:
      path: ShareExtension/Info.plist
      properties:
        CFBundleDisplayName: ${JSON.stringify(appName)}
        CFBundleShortVersionString: ${JSON.stringify(version)}
        CFBundleVersion: ${JSON.stringify(build)}
        YonderShareGroup: ${JSON.stringify(shareGroup)}
        YonderShareKeychainGroup: ${JSON.stringify(keychainGroup)}
        NSExtension:
          NSExtensionPointIdentifier: com.apple.share-services
          NSExtensionPrincipalClass: $(PRODUCT_MODULE_NAME).ShareViewController
          NSExtensionAttributes:
            IntentsSupported: [INSendMessageIntent]
            NSExtensionActivationRule:
              NSExtensionActivationDictionaryVersion: 2
              NSExtensionActivationSupportsText: true
              NSExtensionActivationSupportsWebURLWithMaxCount: 10
              NSExtensionActivationSupportsImageWithMaxCount: 10
              NSExtensionActivationSupportsMovieWithMaxCount: 10
              NSExtensionActivationSupportsFileWithMaxCount: 10
              NSExtensionActivationSupportsAttachmentsWithMaxCount: 10
`;
	}
	if (notificationService) {
		widgetSpec = widgetSpec.replace(
			"      - target: RecordingWidget",
			"      - target: RecordingWidget\n      - target: NotificationService",
		);
		widgetSpec += `
  NotificationService:
    type: app-extension
    platform: iOS
    deploymentTarget: "15.0"
    sources:
      - path: ../../../apple/NotificationService
      - path: RecordingBot.png
    settings:
      base:
        CODE_SIGN_IDENTITY: "iPhone Developer"
        PRODUCT_BUNDLE_IDENTIFIER: ${JSON.stringify(`${bundleId}.notifications`)}
        SKIP_INSTALL: YES
        SWIFT_VERSION: "5.0"
        APPLICATION_EXTENSION_API_ONLY: YES
    info:
      path: NotificationService/Info.plist
      properties:
        CFBundleDisplayName: ${JSON.stringify(appName)}
        CFBundleShortVersionString: ${JSON.stringify(version)}
        CFBundleVersion: ${JSON.stringify(build)}
        NSExtension:
          NSExtensionPointIdentifier: com.apple.usernotifications.service
          NSExtensionPrincipalClass: $(PRODUCT_MODULE_NAME).NotificationService
`;
	} else {
		console.log("prepare-ios: communication notifications disabled; retaining standard APNs alerts");
	}
	// The white app tile leaves room for the bubble tail inside the system's circular crop.
	copyFileSync(brandIcon, join(apple, "RecordingBot.png"));
	const schemes = existsSync(infoPlist)
		? (JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", infoPlist], { encoding: "utf8" }))
				.CFBundleURLTypes ?? [])
		: [];
	generateProject(
		`${widgetSpec}
  RecordingWidget:
    type: app-extension
    platform: iOS
    deploymentTarget: "16.2"
    sources:
      - path: ../../../apple/RecordingWidget
      - path: RecordingBot.png
      - path: ../../../../../plugins/meeting-recorder/ios/Sources/RecordingActivityAttributes.swift
      - path: ../../../../../plugins/background-tasks/ios/Sources/TransferActivityAttributes.swift
    settings:
      base:
        CODE_SIGN_IDENTITY: "iPhone Developer"
        PRODUCT_BUNDLE_IDENTIFIER: ${JSON.stringify(widgetId)}
        SKIP_INSTALL: YES
        SWIFT_VERSION: "5.0"
        APPLICATION_EXTENSION_API_ONLY: YES
    info:
      path: RecordingWidget/Info.plist
      properties:
        CFBundleDisplayName: ${JSON.stringify(appName)}
        CFBundleShortVersionString: ${JSON.stringify(version)}
        CFBundleVersion: ${JSON.stringify(build)}
        NSExtension:
          NSExtensionPointIdentifier: com.apple.widgetkit-extension
`,
		version,
		build,
	);
	if (notificationService) {
		execFileSync("/usr/bin/plutil", [
			"-replace",
			"com\\.apple\\.developer\\.usernotifications\\.communication",
			"-bool",
			"true",
			entitlements,
		]);
	}
	if (shareEnabled) {
		execFileSync("/usr/bin/plutil", [
			"-replace",
			"com\\.apple\\.security\\.application-groups",
			"-json",
			JSON.stringify([shareGroup]),
			entitlements,
		]);
		execFileSync("/usr/bin/plutil", ["-replace", "YonderShareGroup", "-string", shareGroup, infoPlist]);
		execFileSync("/usr/bin/plutil", ["-replace", "YonderShareKeychainGroup", "-string", keychainGroup, infoPlist]);
	}
	if (notificationService || shareEnabled) {
		const info = JSON.parse(
			execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", infoPlist], { encoding: "utf8" }),
		);
		const activities = new Set(info.NSUserActivityTypes ?? []);
		activities.add("INSendMessageIntent");
		execFileSync("/usr/bin/plutil", [
			"-replace",
			"NSUserActivityTypes",
			"-json",
			JSON.stringify([...activities]),
			infoPlist,
		]);
	}
	execFileSync("/usr/bin/plutil", ["-replace", "NSSupportsLiveActivities", "-bool", "true", infoPlist]);
	execFileSync("/usr/bin/plutil", [
		"-replace",
		"CFBundleURLTypes",
		"-json",
		JSON.stringify([
			...schemes.filter((item) => item.CFBundleURLName !== widgetId),
			{ CFBundleURLName: widgetId, CFBundleURLSchemes: [widgetId] },
		]),
		infoPlist,
	]);
}

prepareProject();
applyIcons();
applySigning();
applyExportCompliance();
applyAppleFrameworks();
applyNotifications();
applySharedKeychainAndIdentity();
configureWechatIos(infoPlist, entitlements);
// Tao's scene delegate keeps UIKit and WKWebView safe areas current after rotation.
execFileSync("/usr/bin/plutil", [
	"-replace",
	"UIApplicationSceneManifest",
	"-json",
	JSON.stringify({
		UIApplicationSupportsMultipleScenes: false,
		UISceneConfigurations: {
			UIWindowSceneSessionRoleApplication: [
				{ UISceneConfigurationName: "Default Configuration", UISceneDelegateClassName: "TaoSceneDelegate" },
			],
		},
	}),
	infoPlist,
]);
// WKWebView requests camera access only on a deliberate scan or photo action.
execFileSync("/usr/bin/plutil", [
	"-replace",
	"NSCameraUsageDescription",
	"-string",
	"Scan QR codes or take photos in chats and recordings / 扫描二维码，或在聊天和录音中拍照",
	infoPlist,
]);
execFileSync("/usr/bin/plutil", [
	"-replace",
	"NSMicrophoneUsageDescription",
	"-string",
	"Record voice messages and meeting audio / 录制语音消息和会议音频",
	infoPlist,
]);
execFileSync("/usr/bin/plutil", [
	"-replace",
	"NSLocationWhenInUseUsageDescription",
	"-string",
	"Use your current location or set a place reminder, only when you ask / 仅在你主动操作时获取当前位置或设置地点提醒",
	infoPlist,
]);
for (const key of ["NSCalendarsUsageDescription", "NSCalendarsFullAccessUsageDescription"]) {
	execFileSync("/usr/bin/plutil", [
		"-replace",
		key,
		"-string",
		"Allow your Agent to read calendar events when you use the Calendar connector / 允许智能体通过日历连接器读取日程",
		infoPlist,
	]);
}
execFileSync("/usr/bin/plutil", [
	"-replace",
	"NSLocalNetworkUsageDescription",
	"-string",
	"Discover your own 小未 devices on the local network for faster direct links / 发现同一局域网下你自己的小未设备以建立直连",
	infoPlist,
]);
execFileSync("/usr/bin/plutil", [
	"-replace",
	"NSBonjourServices",
	"-json",
	JSON.stringify(["_yonder._tcp"]),
	infoPlist,
]);
execFileSync("/usr/bin/plutil", [
	"-replace",
	"PHPhotoLibraryPreventAutomaticLimitedAccessAlert",
	"-bool",
	"true",
	infoPlist,
]);
// The native meeting recorder owns capture when the WebView is suspended or the device locks.
const backgroundModes =
	JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", infoPlist], { encoding: "utf8" }))
		.UIBackgroundModes ?? [];
if (!backgroundModes.includes("audio")) backgroundModes.push("audio");
// The silent push that follows a read removes the delivered notification and sets the badge.
if (!backgroundModes.includes("remote-notification")) backgroundModes.push("remote-notification");
// Compliant iOS background sync for connector photo delta & compressed cloud copy staging.
if (!backgroundModes.includes("fetch")) backgroundModes.push("fetch");
if (!backgroundModes.includes("processing")) backgroundModes.push("processing");
execFileSync("/usr/bin/plutil", ["-replace", "UIBackgroundModes", "-json", JSON.stringify(backgroundModes), infoPlist]);
const bgTaskIds =
	JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", infoPlist], { encoding: "utf8" }))
		.BGTaskSchedulerPermittedIdentifiers ?? [];
for (const identifier of ["net.yonderbot.app.photo-sync.refresh", "net.yonderbot.app.photo-sync.processing"]) {
	if (!bgTaskIds.includes(identifier)) bgTaskIds.push(identifier);
}
execFileSync("/usr/bin/plutil", [
	"-replace",
	"BGTaskSchedulerPermittedIdentifiers",
	"-json",
	JSON.stringify(bgTaskIds),
	infoPlist,
]);
