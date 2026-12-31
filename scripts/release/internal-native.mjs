import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isolatedUpdaterKey, releaseOrigin } from "./internal-desktop-key.mjs";
import { internalOrigin } from "./internal-origin.mjs";
import { internalFiles } from "./internal-verify.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const desktop = join(root, "apps/desktop");
const target = join(desktop, "src-tauri/target/internal");
const hosts = { macos: "darwin", windows: "win32" };
export const internalProductName = "小未内测";

export function nativePlan(platform, env) {
	const ios = platform === "ios";
	if (!ios && !Object.hasOwn(hosts, platform)) {
		throw new Error(
			"Mobile builds blocked until separate app IDs, native plugins, signing and push profiles are ready",
		);
	}
	if (env.VITE_YONDER_ENVIRONMENT !== "internal") throw new Error("Set VITE_YONDER_ENVIRONMENT=internal");
	const origin = internalOrigin(env.VITE_API_BASE);
	const scope = createHash("sha256").update(origin).digest("hex").slice(0, 16);
	if (ios && !origin.startsWith("https:")) throw new Error("iPhone requires a reachable internal HTTPS origin");
	const identifier = ios ? `dev.yonder.ios.internal.x${scope}` : `dev.yonder.desktop.internal.x${scope}`;
	const socket = origin.replace(/^http/, "ws");
	const csp = [
		"default-src 'self'",
		"script-src 'self' blob:",
		"script-src-attr 'none'",
		"style-src 'self' 'unsafe-inline'",
		`img-src 'self' data: blob: ${origin}`,
		`media-src 'self' blob: ${origin}`,
		"font-src 'self' data:",
		`connect-src 'self' ipc: http://ipc.localhost ${origin} ${socket}`,
		"worker-src 'self' blob:",
		"frame-src 'none'",
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'self'",
		"frame-ancestors 'none'",
	].join("; ");
	const capability = JSON.parse(
		readFileSync(
			join(desktop, ios ? "src-tauri/capabilities/mobile.json" : "src-tauri/capabilities/desktop.json"),
			"utf8",
		),
	);
	capability.identifier = ios ? "internal-ios" : "internal-desktop";
	capability.permissions = capability.permissions.filter(
		(p) => typeof p === "string" && !/^(updater|process|yonder-device-download|yonder-notifications):/.test(p),
	);
	return {
		platform,
		origin,
		...(ios
			? {
					simulatorOnly: true,
					reason:
						"Production shared Keychain group, background photo sessions and signing must be isolated before iOS builds",
					devAutoLogin: false,
					signing: false,
				}
			: {}),
		config: {
			identifier,
			productName: internalProductName,
			...(platform === "macos" ? { mainBinaryName: "yonder-internal" } : {}),
			plugins: { updater: null },
			bundle: {
				createUpdaterArtifacts: false,
				...(ios ? { resources: [] } : platform === "macos" ? { targets: ["app"] } : { active: false }),
			},
			app: {
				windows: JSON.parse(readFileSync(join(desktop, "src-tauri/tauri.conf.json"), "utf8")).app.windows.map(
					(window) => ({ ...window, title: internalProductName }),
				),
				security: {
					csp,
					devCsp: csp,
					capabilities: ios ? [capability, "apple-resources"] : [capability, "contacts", "apple-resources"],
				},
			},
		},
	};
}

export function buildEnvironment(plan, source) {
	const env = {};
	// Only the dedicated signing drivers opt in. A temporary build never inherits a key by itself.
	if (Object.hasOwn(hosts, plan.platform) && (plan.pubkey || source.TAURI_YONDER_INTERNAL_RELEASE === "desktop")) {
		const pin = plan.pubkey ?? source.TAURI_YONDER_INTERNAL_UPDATER_PUBKEY;
		const pubkey = isolatedUpdaterKey({
			YONDER_INTERNAL_UPDATER_PUBKEY: plan.pubkey ? source.YONDER_INTERNAL_UPDATER_PUBKEY : pin,
			TAURI_UPDATER_PUBKEY: source.TAURI_UPDATER_PUBKEY,
		});
		if (pin !== pubkey || createHash("sha256").update(plan.origin).digest("hex") !== releaseOrigin)
			throw new Error("Wrong shared desktop scope");
		env.TAURI_YONDER_INTERNAL_UPDATER_PUBKEY = pubkey;
		env.VITE_YONDER_INTERNAL_UPDATES = "desktop";
	}
	for (const name of [
		"PATH",
		"HOME",
		"LANG",
		"TMPDIR",
		"TEMP",
		"TMP",
		"USERPROFILE",
		"APPDATA",
		"LOCALAPPDATA",
		"SystemRoot",
		"ComSpec",
		"PATHEXT",
		"ProgramFiles",
		"ProgramFiles(x86)",
		"RUSTUP_HOME",
		"CARGO_HOME",
	]) {
		if (source[name]) env[name] = source[name];
	}
	return {
		...env,
		CARGO_TARGET_DIR: target,
		CARGO_NET_OFFLINE: "true",
		YONDER_INTERNAL_DESKTOP_ID: plan.config.identifier,
		TAURI_YONDER_INTERNAL_ORIGIN: plan.origin,
		TAURI_YONDER_INTERNAL_ID: plan.config.identifier,
		VITE_YONDER_ENVIRONMENT: "internal",
		VITE_API_BASE: plan.origin,
		VITE_YONDER_DEV_AUTOLOGIN: "0",
	};
}

function build(plan) {
	if (plan.simulatorOnly) throw new Error(plan.reason);
	if (process.platform !== hosts[plan.platform]) throw new Error("Run on the target OS");
	const env = buildEnvironment(plan, process.env);
	function run(command, args, cwd = desktop) {
		const result = spawnSync(command, args, { cwd, env, stdio: "inherit" });
		if (result.error) throw result.error;
		if (result.status !== 0) throw new Error(`${command} failed`);
	}
	mkdirSync(target, { recursive: true });
	const folder = mkdtempSync(join(target, "web-"));
	const dir = join(folder, "dist");
	try {
		run(
			process.execPath,
			[join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dir],
			join(root, "apps/web"),
		);
		internalFiles(folder, "web", plan.origin);
		const config = { ...plan.config, build: { frontendDist: dir } };
		run(process.execPath, [
			join(desktop, "node_modules/@tauri-apps/cli/tauri.js"),
			"build",
			"--no-sign",
			...(plan.origin.startsWith("https:") ? ["--features", "internal-admin"] : []),
			...(plan.platform === "windows" ? ["--no-bundle"] : []),
			"--config",
			JSON.stringify(config),
			"--",
			"--offline",
			"--locked",
		]);
		mkdirSync(join(desktop, ".data"), { recursive: true });
		const output = mkdtempSync(join(desktop, ".data/internal-"));
		if (plan.platform === "macos") {
			const app = join(target, `release/bundle/macos/${internalProductName}.app`);
			// Ad hoc only. No Apple identity, notarization or upload.
			run("/usr/bin/codesign", ["--force", "--sign", "-", "--timestamp=none", app]);
			run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
			cpSync(app, join(output, `${internalProductName}.app`), { recursive: true, verbatimSymlinks: true });
			run("/usr/bin/codesign", ["--verify", "--deep", "--strict", join(output, `${internalProductName}.app`)]);
		} else {
			const release = join(target, "release");
			cpSync(join(release, "yonder-desktop.exe"), join(output, "yonder-internal.exe"));
			for (const resource of ["artifact-scripts", "qq-mail"])
				cpSync(join(release, resource), join(output, resource), { recursive: true });
		}
		console.log(output);
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const [platform, flag, ...rest] = process.argv.slice(2);
	if (rest.length || (flag !== undefined && flag !== "--plan")) throw new Error("Expected platform [--plan]");
	if (platform === "android") {
		const { internalAndroid } = await import("./internal-android.mjs");
		await internalAndroid(process.env, flag === "--plan");
	} else {
		const plan = nativePlan(platform, process.env);
		if (flag === "--plan") console.log(JSON.stringify(plan, null, 2));
		else if (plan.simulatorOnly) {
			const { buildIos } = await import("./internal-ios.mjs");
			await buildIos(plan, buildEnvironment(plan, process.env));
		} else build(plan);
	}
}
