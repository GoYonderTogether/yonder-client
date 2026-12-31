import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { internalOrigin } from "./internal-origin.mjs";
import { internalFiles } from "./internal-verify.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const simulator = "aarch64-apple-ios-sim";

export function simulatorConfig(plan) {
	const origin = internalOrigin(plan.origin);
	const id = `dev.yonder.ios.internal.x${createHash("sha256").update(origin).digest("hex").slice(0, 16)}`;
	if (
		plan.platform !== "ios" ||
		plan.simulatorOnly !== true ||
		plan.config.identifier !== id ||
		!origin.startsWith("https:") ||
		plan.signing !== false ||
		plan.devAutoLogin !== false
	)
		throw new Error("Expected isolated simulator plan");
	const security = plan.config.app.security;
	if (
		!security.csp.includes(origin) ||
		/yonderbot\.net|zethai\.cn|notifications:|updater:/.test(JSON.stringify(security))
	)
		throw new Error("Unsafe iOS capability or CSP");
	return {
		productName: plan.config.productName,
		identifier: id,
		version: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version,
		build: { frontendDist: "../../../dist" },
		app: { windows: [{ label: "main", title: plan.config.productName }], security },
		bundle: { active: false, icon: ["icons/icon.png"] },
	};
}

export function buildIos(plan, source) {
	return compileUnsignedIos(plan, source, simulator);
}

// Local signing is a separate, private step. The default CLI still builds only the simulator.
export function compileUnsignedIos(plan, source, target) {
	if (target !== simulator && target !== "aarch64-apple-ios") throw new Error("Unsupported Apple target");
	const config = simulatorConfig(plan);
	if (process.platform !== "darwin" || process.arch !== "arm64") throw new Error("Requires Apple silicon and Xcode");
	const base = join(root, "apps/desktop/src-tauri/target/internal");
	mkdirSync(base, { recursive: true });
	const dir = mkdtempSync(join(base, "ios-"));
	console.log(dir);
	const crate = join(dir, "apps/desktop/src-tauri");
	const toolchain = dirname(
		execFileSync("rustup", ["which", "--toolchain", "1.99.0", "rustc"], { env: source, encoding: "utf8" }).trim(),
	);
	// SwiftPM cannot nest its manifest sandbox in the outer offline build sandbox.
	const bin = join(dir, "bin");
	mkdirSync(bin);
	writeFileSync(
		join(bin, "swift"),
		`#!/bin/sh
if [ "$1" = build ]; then
  exec /usr/bin/swift "$@" --disable-sandbox --skip-update
fi
exec /usr/bin/swift "$@"
`,
		{ mode: 0o700 },
	);
	const env = {
		...source,
		PATH: [bin, toolchain, source.PATH].join(delimiter),
		CARGO_NET_OFFLINE: "true",
		CARGO_TARGET_DIR: join(dir, "target"),
		CARGO_PROFILE_DEV_DEBUG: "0",
		YONDER_EDGE_ENGINE: "0",
		VITE_API_BASE: plan.origin,
		VITE_YONDER_ENVIRONMENT: "internal",
		VITE_YONDER_DEV_AUTOLOGIN: "0",
		IPHONEOS_DEPLOYMENT_TARGET: "16.0",
		GIT_TERMINAL_PROMPT: "0",
		GIT_CONFIG_GLOBAL: "/dev/null",
		GIT_ALLOW_PROTOCOL: "file",
	};
	const run = (cmd, args, cwd = crate) => execFileSync(cmd, args, { cwd, env, stdio: "inherit" });
	run(
		process.execPath,
		[join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", join(dir, "dist")],
		join(root, "apps/web"),
	);
	internalFiles(dir, "web", plan.origin);
	function stage(base, paths) {
		for (const name of paths) cpSync(join(root, base, name), join(dir, base, name), { recursive: true });
	}
	stage("apps/desktop/src-tauri", [
		"src",
		"Cargo.toml",
		"Cargo.lock",
		"build.rs",
		"build_alarms.rs",
		"capabilities",
		"icons/icon.png",
		"env-manifest.json",
	]);
	stage("apps/desktop", ["apple"]);
	stage("plugins/ios-activity", ["Package.swift", "Sources"]);
	stage("plugins/background-tasks", [
		"src",
		"Cargo.toml",
		"build.rs",
		"permissions/default.toml",
		"ios/Sources",
		"ios/Package.swift",
		"ios/Package.resolved",
	]);
	stage("plugins/meeting-recorder", [
		"src",
		"Cargo.toml",
		"build.rs",
		"build_edge.rs",
		"permissions",
		"ios/Sources",
		"ios/Package.swift",
		"ios/Package.resolved",
	]);
	for (const name of ["IosKeychain.mm", "ApplePhotoCopyUploader.mm"]) {
		const path = join(dir, "apps/desktop/apple", name);
		const original = readFileSync(path, "utf8");
		if (!original.includes("net.yonderbot.app")) throw new Error("Recheck iOS storage identifiers");
		writeFileSync(path, original.replaceAll("net.yonderbot.app", config.identifier));
	}
	writeFileSync(join(crate, "tauri.conf.json"), JSON.stringify(config, null, 2));
	run("/usr/bin/sandbox-exec", [
		"-p",
		'(version 1)(allow default)(deny network-outbound (remote ip "*:*"))',
		join(toolchain, "cargo"),
		"build",
		"--lib",
		"--offline",
		"--locked",
		"--target",
		target,
		"--features",
		"tauri/custom-protocol,internal-admin",
	]);
	return linkIos(dir, config, env, target);
}

export function linkSimulator(dir, config, env) {
	return linkIos(dir, config, env, simulator);
}

export const iosFrameworks =
	"UIKit Foundation WebKit CoreGraphics QuartzCore Network CoreFoundation MediaPlayer AVFoundation AVKit QuickLook PhotosUI CoreLocation MapKit ImageIO Security UniformTypeIdentifiers BackgroundTasks EventKit Contacts Photos Vision UserNotifications AudioToolbox CoreMedia SystemConfiguration MobileCoreServices CoreText CoreVideo CoreAudio Accelerate".split(
		" ",
	);

function linkIos(dir, config, env, target) {
	const sim = target === simulator;
	const app = join(dir, "Yonder Internal.app");
	const exec = (cmd, args) => execFileSync(cmd, args, { cwd: dir, env, encoding: "utf8" }).trim();
	const platform = sim ? "iphonesimulator" : "iphoneos";
	const sdk = exec("xcrun", ["--sdk", platform, "--show-sdk-path"]);
	const architecture = sim ? "arm64-apple-ios16.0-simulator" : "arm64-apple-ios16.0";
	const privacy = JSON.parse(
		exec("plutil", ["-convert", "json", "-o", "-", join(root, "apps/desktop/src-tauri/Info.ios.plist")]),
	);
	const plist = {
		...Object.fromEntries(Object.entries(privacy).filter(([name]) => name.endsWith("UsageDescription"))),
		NSMicrophoneUsageDescription: "Record audio in this internal build",
		CFBundleIdentifier: config.identifier,
		CFBundleName: config.productName,
		CFBundleDisplayName: config.productName,
		CFBundleExecutable: "YonderInternal",
		CFBundleShortVersionString: config.version,
		CFBundleVersion: "1",
		CFBundlePackageType: "APPL",
		CFBundleSupportedPlatforms: [sim ? "iPhoneSimulator" : "iPhoneOS"],
		UIDeviceFamily: [1, 2],
		MinimumOSVersion: "16.0",
		UILaunchScreen: {},
	};
	mkdirSync(app, { recursive: true });
	writeFileSync(join(dir, "app.json"), JSON.stringify(plist));
	exec("plutil", ["-convert", "xml1", "-o", join(app, "Info.plist"), "app.json"]);
	writeFileSync(join(dir, "main.c"), "extern void start_app(void); int main(void){ start_app(); return 0; }");
	exec("xcrun", [
		"--sdk",
		platform,
		"clang",
		"-target",
		architecture,
		"-isysroot",
		sdk,
		"-c",
		"main.c",
		"-o",
		"main.o",
	]);
	exec("xcrun", [
		"--sdk",
		platform,
		"swiftc",
		"-target",
		architecture,
		"-sdk",
		sdk,
		"main.o",
		join(dir, "target", target, "debug/libyonder_desktop_lib.a"),
		"-lc++",
		"-lz",
		"-lsqlite3",
		"-liconv",
		"-Xlinker",
		"-dead_strip",
		"-Xlinker",
		"-weak_framework",
		"-Xlinker",
		"AlarmKit",
		...iosFrameworks.flatMap((lib) => ["-framework", lib]),
		"-o",
		join(app, "YonderInternal"),
	]);
	const binary = join(app, "YonderInternal");
	const info = exec("xcrun", ["vtool", "-show-build", binary]);
	if (!sim) {
		if (!/platform\s+IOS\b/.test(info)) throw new Error("Expected an iPhone executable");
		return app;
	}
	if (!/platform\s+IOSSIMULATOR/.test(info)) throw new Error("Expected an iOS simulator executable");
	const manifest = {
		target,
		environment: "internal",
		identifier: config.identifier,
		version: config.version,
		origin: env.VITE_API_BASE,
		devAutoLogin: false,
		sha256: createHash("sha256").update(readFileSync(binary)).digest("hex"),
	};
	writeFileSync(join(dir, "simulator.json"), JSON.stringify(manifest, null, 2));
	console.log(app);
}
