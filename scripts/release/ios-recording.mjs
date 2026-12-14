import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { appStoreConnectApi, tokenFromEnvironment } from "./testflight-outer.mjs";

// The rollout is limited to the existing app. Never borrow another app's signing assets.
const widgetId = "net.yonderbot.app.recording";
const quiet = { stdio: ["ignore", "pipe", "pipe"] };
const run = (command, args) => execFileSync(command, args, quiet);
const value = (plist, key) =>
	execFileSync("plutil", ["-extract", key, "raw", "-"], {
		stdio: "pipe",
		input: plist,
		encoding: "utf8",
	}).trim();
function has(plist, key) {
	try {
		execFileSync("plutil", ["-extract", key, "xml1", "-o", "/dev/null", "-"], { stdio: "pipe", input: plist });
		return true;
	} catch {
		return false;
	}
}

export async function widgetProfiles(get) {
	const { data } = await get(
		"Recording bundle",
		`/v1/bundleIds?filter[identifier]=${widgetId}&fields[bundleIds]=identifier&limit=2`,
	);
	if (!data?.length) return [];
	if (data.length !== 1 || !data[0].id || data[0].attributes?.identifier !== widgetId) throw new Error("Wrong bundle");
	const base = `/v1/bundleIds/${encodeURIComponent(data[0].id)}/profiles`;
	const profiles = [];
	let path = `${base}?fields[profiles]=profileType,profileState,profileContent,expirationDate&limit=200`;
	while (path) {
		const page = await get("Recording profiles", path);
		for (const { attributes: a } of page.data) {
			if (
				a?.profileType === "IOS_APP_STORE" &&
				a.profileState === "ACTIVE" &&
				Date.parse(a.expirationDate) > Date.now()
			)
				profiles.push(a);
		}
		path = page.links?.next ? base + new URL(page.links.next).search : "";
	}
	return profiles
		.sort((a, b) => Date.parse(b.expirationDate) - Date.parse(a.expirationDate))
		.map((a) => a.profileContent);
}

// Code signing identities are reported by security as SHA-1 fingerprints. Only an identity
// available with its private key in this build's isolated keychain is eligible.
export function inspectProfile(plist, team, identities) {
	const name = value(plist, "Name");
	const uuid = value(plist, "UUID");
	if (
		!name ||
		/["\\$\p{Cc}]/u.test(name) ||
		!/^[a-f0-9-]{36}$/i.test(uuid) ||
		value(plist, "TeamIdentifier.0") !== team ||
		value(plist, "Platform.0") !== "iOS" ||
		value(plist, "Entitlements.com\\.apple\\.developer\\.team-identifier") !== team ||
		value(plist, "Entitlements.application-identifier") !== `${team}.${widgetId}` ||
		value(plist, "Entitlements.get-task-allow") !== "false" ||
		has(plist, "ProvisionedDevices") ||
		has(plist, "ProvisionsAllDevices") ||
		!(Date.parse(value(plist, "ExpirationDate")) > Date.now())
	)
		return null;
	for (let index = 0; has(plist, `DeveloperCertificates.${index}`); index++) {
		const der = Buffer.from(value(plist, `DeveloperCertificates.${index}`), "base64");
		if (identities.includes(createHash("sha1").update(der).digest("hex").toUpperCase())) return { name, uuid };
	}
	return null;
}

export async function installWidget(env, discover) {
	const { RUNNER_TEMP, HOME, GITHUB_ENV, GITHUB_STEP_SUMMARY, TEAM_ID, BUNDLE_ID, RECORDING_PROFILE_BASE64 } = env;
	if (`${BUNDLE_ID}.recording` !== widgetId) throw new Error("Unexpected bundle");
	const dir = join(RUNNER_TEMP, "yonder-signing");
	const keychain = join(dir, "yonder.keychain-db");
	const path = join(dir, "recording.mobileprovision");
	let profiles;
	let reason = "未找到匹配的 App Store 描述文件";
	if (RECORDING_PROFILE_BASE64) profiles = [RECORDING_PROFILE_BASE64];
	else {
		try {
			profiles = await discover();
		} catch (err) {
			const status = err.message?.match(/HTTP (\d{3})/)?.[1];
			reason = `无法读取 App Store Connect 描述文件${status ? ` (HTTP ${status})` : ""}`;
			profiles = [];
		}
	}
	if (profiles.length) {
		const identities =
			run("security", ["find-identity", "-v", "-p", "codesigning", keychain])
				.toString()
				.match(/\b[A-F0-9]{40}\b/g) ?? [];
		for (const encoded of profiles) {
			writeFileSync(path, Buffer.from(encoded, "base64"), { mode: 0o600 });
			const plist = run("security", ["cms", "-D", "-k", keychain, "-i", path]);
			const profile = inspectProfile(plist, TEAM_ID, identities);
			if (!profile) continue;
			copyFileSync(path, join(HOME, "Library/MobileDevice/Provisioning Profiles", `${profile.uuid}.mobileprovision`));
			appendFileSync(GITHUB_ENV, `IOS_RECORDING_PROFILE_NAME=${profile.name}\n`);
			return;
		}
		if (RECORDING_PROFILE_BASE64) throw new Error("Invalid widget profile");
		reason = "没有符合当前签名团队和发行证书的描述文件";
	}
	const note = `本次构建不含灵动岛及锁屏录音状态。\n${widgetId} ${reason}。请配置 IOS_RECORDING_PROVISIONING_PROFILE_BASE64 或授权读取已有描述文件。`;
	appendFileSync(GITHUB_STEP_SUMMARY, `### ⚠️ ${note}\n`);
	const required = env.REQUIRE_RECORDING_WIDGET === "true";
	console.log(`::${required ? "error" : "warning"}::${note.replace("\n", " ")}`);
	if (required) throw new Error("Recording widget required");
}

export function verifyWidget(app, env) {
	const { TEAM_ID, MARKETING_VERSION, BUILD_NUMBER } = env;
	const ext = join(app, "PlugIns/RecordingWidget.appex");
	const host = join(app, "Info.plist");
	const info = join(ext, "Info.plist");
	const get = (path, key) => run("plutil", ["-extract", key, "raw", path]).toString().trim();
	const schemes = JSON.parse(run("plutil", ["-extract", "CFBundleURLTypes", "json", "-o", "-", host]));
	if (
		get(host, "NSSupportsLiveActivities") !== "true" ||
		!schemes.some((s) => s.CFBundleURLSchemes?.includes(widgetId)) ||
		get(info, "CFBundleIdentifier") !== widgetId ||
		get(info, "NSExtension.NSExtensionPointIdentifier") !== "com.apple.widgetkit-extension" ||
		get(info, "CFBundleShortVersionString") !== MARKETING_VERSION ||
		get(info, "CFBundleVersion") !== BUILD_NUMBER
	)
		throw new Error("Invalid widget");
	run("codesign", ["--verify", "--strict", ext]);
	const signed = run("codesign", ["-d", "--entitlements", "-", "--xml", ext]);
	if (
		value(signed, "application-identifier") !== `${TEAM_ID}.${widgetId}` ||
		value(signed, "com\\.apple\\.developer\\.team-identifier") !== TEAM_ID
	)
		throw new Error("Invalid widget signature");
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		if (process.argv[2] === "verify") verifyWidget(process.argv[3], process.env);
		else if (process.argv[2] === "install")
			await installWidget(process.env, () =>
				widgetProfiles(
					appStoreConnectApi(tokenFromEnvironment(process.env, Buffer.from(process.env.KEY_BASE64, "base64"))),
				),
			);
		else throw new Error("Unexpected command");
	} catch {
		console.error(
			"::error::Recording widget verification failed. Check the extension profile, distribution identity, bundle and version.",
		);
		process.exitCode = 1;
	}
}
