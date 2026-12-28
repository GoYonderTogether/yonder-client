import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	copyFileSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { internalOrigin } from "./internal-origin.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
export function androidPlan(env) {
	if (env.VITE_YONDER_ENVIRONMENT !== "internal") throw new Error("Internal environment required");
	const origin = internalOrigin(env.VITE_API_BASE);
	if (!origin.startsWith("https://")) throw new Error("Android requires isolated HTTPS");
	const scope = createHash("sha256").update(origin).digest("hex").slice(0, 16);
	return {
		origin,
		applicationId: `net.yonderbot.app.internal.x${scope}`,
		target: "aarch64",
		signing: "debug",
		push: false,
		updates: false,
	};
}

export function internalGradle(source, plan) {
	const id = 'applicationId = "net.yonderbot.app"';
	const release = 'getByName("release") {';
	if (
		source.split(id).length !== 2 ||
		source.split(release).length !== 2 ||
		/signingConfig|google-services/.test(source)
	)
		throw new Error("Unexpected Android template");
	// Keep Tauri's JNI namespace intact. Only the Android installation identity changes.
	return source
		.replace(id, `applicationId = "${plan.applicationId}"`)
		.replace(release, `${release}\n            signingConfig = signingConfigs.getByName("debug")`)
		.replace(/.*com.google.firebase:firebase-messaging:.+\n/g, "");
}

export function offlineMirror(source, mirror) {
	const manifest = JSON.parse(readFileSync(join(mirror, "manifest.json"), "utf8"));
	const filters = Object.entries(manifest).map(([id, files]) => {
		if (!/^[a-zA-Z0-9_.-]+:[a-zA-Z0-9_-]+:[0-9]+(?:\.[0-9]+)*$/.test(id) || id.includes(".."))
			throw new Error("Invalid Maven coordinate");
		const [group, name, version] = id.split(":");
		const dir = join(mirror, ...group.split("."), name, version);
		const names = readdirSync(dir);
		if (!names.length || names.length !== Object.keys(files).length) throw new Error("Unexpected offline Maven files");
		for (const file of names) {
			if (
				!file.startsWith(`${name}-${version}.`) ||
				createHash("sha256")
					.update(readFileSync(join(dir, file)))
					.digest("hex") !== files[file]
			)
				throw new Error("Invalid offline Maven checksum");
		}
		return `includeVersion("${group}", "${name}", "${version}")`;
	});
	if (!filters.length) throw new Error("Empty Maven repository");
	return source.replace(
		/repositories \{/g,
		`repositories {\n maven { url = uri(${JSON.stringify(mirror)}); content { ${filters.join("; ")} } }`,
	);
}

function edit(file, transform) {
	writeFileSync(file, transform(readFileSync(file, "utf8")));
}

export function internalAndroid(source, planOnly, shared) {
	const plan = shared?.plan ?? androidPlan(source);
	if (planOnly) {
		console.log(JSON.stringify(plan));
		return;
	}
	if (process.platform !== "darwin") throw new Error("Android offline builder requires macOS sandbox");
	const base = join(root, "apps/desktop/.data");
	mkdirSync(base, { recursive: true });

	const stages = join(root, "apps/desktop/src-tauri/target");
	mkdirSync(stages, { recursive: true });
	const cache = join(stages, plan.applicationId);
	mkdirSync(cache, { recursive: true });
	const lock = join(cache, "building");
	mkdirSync(lock);
	try {
		const work = mkdtempSync(join(stages, "internal-android-"));
		const desktop = join(work, "apps/desktop");
		const tauri = join(desktop, "src-tauri");
		const android = join(tauri, "gen/android");
		const app = join(android, "app");
		const home = join(work, "home");
		const sdk = source.ANDROID_HOME || join(source.HOME, "Library/Android/sdk");
		const ndk = source.NDK_HOME || join(sdk, "ndk/android-ndk-r28c");
		const java = source.JAVA_HOME || "/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home";
		const gradle = join(cache, ".gradle");
		// Android Gradle Plugin manages its own debug.keystore. Keep it stable per origin
		// outside the checkout and never use the user's default Android home.
		const userHome = join(source.HOME, "Library/Application Support/Yonder Internal", plan.applicationId, "android");
		mkdirSync(userHome, { recursive: true, mode: 0o700 });
		if (!lstatSync(userHome).isDirectory()) throw new Error("Unsafe Android home");
		mkdirSync(home, { recursive: true });
		symlinkSync(userHome, join(home, ".android"));
		const env = {
			HOME: home,
			USER: source.USER,
			PATH: [
				join(source.HOME, ".rustup/toolchains/1.99.0-aarch64-apple-darwin/bin"),
				join(java, "bin"),
				join(ndk, "toolchains/llvm/prebuilt/darwin-x86_64/bin"),
				source.PATH,
			].join(":"),
			LANG: "en_US.UTF-8",
			RUSTUP_HOME: join(source.HOME, ".rustup"),
			CARGO_HOME: join(cache, ".cargo"),
			CARGO_NET_OFFLINE: "true",
			CARGO_PROFILE_RELEASE_OPT_LEVEL: "0",
			CARGO_PROFILE_RELEASE_STRIP: "none",
			CARGO_PROFILE_RELEASE_LTO: "false",
			CARGO_PROFILE_RELEASE_CODEGEN_UNITS: "16",
			JAVA_HOME: java,
			ANDROID_HOME: sdk,
			NDK_HOME: ndk,
			ANDROID_USER_HOME: userHome,
			GRADLE_USER_HOME: gradle,
			JAVA_TOOL_OPTIONS: `-Duser.home=${home}`,
			CI: "true",
			npm_config_offline: "true",
			VITE_YONDER_ENVIRONMENT: "internal",
			VITE_API_BASE: plan.origin,
			...(shared && { VITE_YONDER_INTERNAL_UPDATES: "android" }),
			TAURI_YONDER_INTERNAL_ORIGIN: plan.origin,
			TAURI_YONDER_INTERNAL_ID: plan.applicationId,
			VITE_YONDER_DEV_AUTOLOGIN: "0",
		};
		const run = (command, args, cwd = desktop, capture = false) =>
			execFileSync(
				"/usr/bin/sandbox-exec",
				[
					"-p",
					'(version 1)(allow default)(deny network*)(allow network* (local ip "localhost:*")(remote ip "localhost:*"))',
					command,
					...args,
				],
				{ cwd, env, stdio: capture ? "pipe" : "inherit", encoding: "utf8" },
			);
		try {
			const paths = execFileSync(
				"git",
				["ls-files", "-z", "--cached", "apps/desktop", "plugins/meeting-recorder", "plugins/background-tasks"],
				{
					cwd: root,
					encoding: "utf8",
				},
			).split("\0");
			paths.push(
				...execFileSync(
					"git",
					[
						"ls-files",
						"-z",
						"--others",
						"--exclude-standard",
						"apps/desktop/android/*.kt",
						"apps/desktop/src-tauri/src/*.rs",
					],
					{ cwd: root, encoding: "utf8" },
				).split("\0"),
			);
			for (const path of paths) {
				if (!path || /(^|\/)(\.env|gen\/|target\/|google-services|keystore)|\.(jks|p12|keystore)$/.test(path)) continue;
				const src = join(root, path);
				if (!lstatSync(src, { throwIfNoEntry: false })?.isFile()) continue;
				mkdirSync(dirname(join(work, path)), { recursive: true });
				copyFileSync(src, join(work, path));
			}
			symlinkSync(join(root, "apps/desktop/node_modules"), join(desktop, "node_modules"));
			for (const path of [
				".cargo/registry",
				".cargo/yonder-asr",
				".gradle/caches/modules-2",
				".gradle/wrapper/dists/gradle-9.6.1-bin",
			]) {
				const dest = join(cache, path);
				if (existsSync(dest)) continue;
				if (!existsSync(join(source.HOME, path))) throw new Error(`Missing offline Android dependency cache: ${path}`);
				mkdirSync(dirname(dest), { recursive: true });
				run("/bin/cp", ["-cR", join(source.HOME, path), join(work, "seed")]);
				renameSync(join(work, "seed"), dest);
			}
			const target = join(cache, "rust");
			mkdirSync(target, { recursive: true });
			symlinkSync(target, join(tauri, "target"));
			const stage = join(work, "plugins/meeting-recorder/engine/stage.mjs");
			edit(stage, (s) =>
				s.replace(
					"if (valid(target)) return target;",
					'if (valid(target)) return target; throw new Error("Missing pinned offline ASR dependency: " + hash);',
				),
			);
			run(
				process.execPath,
				[stage, "android", "arm64-v8a", join(work, "asr-check")],
				join(work, "plugins/meeting-recorder"),
			);
			const cli = join(desktop, "node_modules/@tauri-apps/cli/tauri.js");
			const config = join(tauri, "tauri.android.conf.json");
			const json = JSON.parse(readFileSync(config, "utf8"));
			const { version } = JSON.parse(readFileSync(join(tauri, "tauri.conf.json"), "utf8"));
			if (!/^0\.\d+\.\d{8}$/.test(version)) throw new Error("Android version missing");
			json.bundle.android.versionCode = Number(version.split(".")[2]);
			const mobile = JSON.parse(readFileSync(join(tauri, "capabilities/mobile.json"), "utf8"));
			mobile.identifier = "internal-mobile";
			mobile.permissions = mobile.permissions.filter((p) => !/^yonder-(notifications|device-download):/.test(p));
			const csp = `default-src 'self'; script-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: ${plan.origin}; media-src 'self' blob: ${plan.origin}; connect-src 'self' ipc: http://ipc.localhost https://ipc.localhost ${plan.origin} ${plan.origin.replace(/^https/, "wss")}; frame-src 'none'; form-action 'self'`;
			Object.assign(json, {
				productName: "Yonder Internal",
				plugins: { updater: null },
				app: { security: { capabilities: [mobile, "android-resources"], csp, devCsp: csp } },
			});
			writeFileSync(config, JSON.stringify(json));
			run(process.execPath, [cli, "android", "init", "--ci", "--skip-targets-install"]);
			run(process.execPath, ["prepare-android.mjs", "--keystore", join(home, "absent.jks")]);
			edit(join(app, "build.gradle.kts"), (s) => internalGradle(s, plan));
			const mirror = join(base, "android-offline-maven");
			if (existsSync(mirror)) edit(join(android, "build.gradle.kts"), (s) => offlineMirror(s, mirror));
			edit(join(app, "src/main/AndroidManifest.xml"), (s) =>
				s
					.replace(/<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES"\s*\/>/g, "")
					.replace(/<service android:name="\.YonderFirebaseMessagingService"[\s\S]*?<\/service>/g, "")
					.replace(/<meta-data android:name="(?:firebase_|com.google.firebase)[^>]+>/g, ""),
			);
			for (const name of ["UpdatePlugin", "YonderNotificationsPlugin"]) {
				writeFileSync(
					join(app, "src/main/java/net/yonderbot/app", `${name}.kt`),
					`package net.yonderbot.app
import android.app.Activity
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Plugin
@TauriPlugin
class ${name}(activity: Activity) : Plugin(activity)
`,
				);
			}
			shared?.stage(app);
			edit(join(android, "gradlew"), (s) =>
				s.replace("#!/bin/sh", '#!/bin/sh\nset -- --offline --no-daemon --no-configuration-cache "$@"'),
			);
			run(
				process.execPath,
				[join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", join(work, "apps/web/dist")],
				join(root, "apps/web"),
			);
			run(process.execPath, [
				cli,
				"android",
				"build",
				"--apk",
				"--target",
				plan.target,
				"--features",
				"internal-admin",
			]);
			const dir = join(app, "build/outputs/apk");
			const apks = readdirSync(dir, { recursive: true }).filter((s) => s.endsWith("-release.apk"));
			if (apks.length !== 1) throw new Error("Expected one signed APK");
			const apk = join(dir, apks[0]);
			const tools = join(sdk, "build-tools/36.0.0");
			run(join(tools, "apksigner"), ["verify", apk]);
			const info = run(join(tools, "aapt"), ["dump", "badging", apk], desktop, true);
			const install = info.includes("REQUEST_INSTALL_PACKAGES");
			if (!info.startsWith(`package: name='${plan.applicationId}'`) || install !== plan.updates)
				throw new Error("Unsafe APK");
			const output = mkdtempSync(join(base, "internal-android-"));
			copyFileSync(apk, join(output, "internal.apk"));
			writeFileSync(
				join(output, "manifest.json"),
				JSON.stringify(
					{ ...plan, version, sha256: createHash("sha256").update(readFileSync(apk)).digest("hex") },
					null,
					2,
				),
			);
			return shared ? output : console.log(output);
		} finally {
			rmSync(work, { recursive: true, force: true });
		}
	} finally {
		rmSync(lock, { recursive: true, force: true });
	}
}
