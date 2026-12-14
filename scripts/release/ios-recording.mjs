import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";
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

async function widgetBundle(get) {
	const { data } = await get(
		"Recording bundle",
		`/v1/bundleIds?filter[identifier]=${widgetId}&fields[bundleIds]=identifier&limit=2`,
	);
	if (data?.length === 0) return null;
	if (data.length !== 1 || !data[0].id || data[0].attributes?.identifier !== widgetId) throw new Error("Wrong bundle");
	return data[0].id;
}
export async function widgetProfiles(get) {
	const id = await widgetBundle(get);
	if (!id) return [];
	const base = `/v1/bundleIds/${encodeURIComponent(id)}/profiles`;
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

const fingerprint = (encoded) => createHash("sha1").update(Buffer.from(encoded, "base64")).digest("hex").toUpperCase();

async function matchingCertificate(api, identities) {
	let path = "/v1/certificates?fields[certificates]=certificateContent,certificateType,expirationDate&limit=200";
	while (path) {
		const page = await api("Distribution certificates", path);
		for (const { id, attributes: a } of page.data) {
			if (
				id &&
				["DISTRIBUTION", "IOS_DISTRIBUTION"].includes(a?.certificateType) &&
				Date.parse(a.expirationDate) > Date.now() &&
				a.certificateContent &&
				identities.includes(fingerprint(a.certificateContent))
			)
				return id;
		}
		path = page.links?.next ? `/v1/certificates${new URL(page.links.next).search}` : "";
	}
	throw new Error("No distribution certificate");
}

// Only create the fixed recording extension. Reconcile uncertain writes by reading back,
// never by retrying a POST or replacing another signing asset.
export async function createWidgetProfile(api, identities) {
	const cert = await matchingCertificate(api, identities);
	let id = await widgetBundle(api);
	if (!id) {
		try {
			const { data } = await api("Register recording extension", "/v1/bundleIds", false, {
				method: "POST",
				data: {
					type: "bundleIds",
					attributes: { name: "Yonder Recording", identifier: widgetId, platform: "IOS" },
				},
			});
			if (!data?.id || data.attributes?.identifier !== widgetId) throw new Error("Unexpected extension bundle");
			id = data.id;
		} catch (error) {
			id = await widgetBundle(api);
			if (!id) throw error;
		}
	}
	try {
		const { data } = await api("Create recording profile", "/v1/profiles", false, {
			method: "POST",
			data: {
				type: "profiles",
				attributes: {
					name: `Yonder Recording ${new Date().toISOString().slice(0, 10)} ${cert}`,
					profileType: "IOS_APP_STORE",
				},
				relationships: {
					bundleId: { data: { type: "bundleIds", id } },
					certificates: { data: [{ type: "certificates", id: cert }] },
				},
			},
		});
		if (data?.attributes?.profileContent) return [data.attributes.profileContent];
	} catch (error) {
		const profiles = await widgetProfiles(api);
		if (profiles.length) return profiles;
		throw error;
	}
	return widgetProfiles(api);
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
		if (identities.includes(fingerprint(value(plist, `DeveloperCertificates.${index}`)))) return { name, uuid };
	}
	return null;
}

export async function installWidget(env, api) {
	const { RUNNER_TEMP, HOME, GITHUB_ENV, GITHUB_STEP_SUMMARY, TEAM_ID, BUNDLE_ID, RECORDING_PROFILE_BASE64 } = env;
	if (`${BUNDLE_ID}.recording` !== widgetId) throw new Error("Unexpected bundle");
	const dir = join(RUNNER_TEMP, "yonder-signing");
	const keychain = join(dir, "yonder.keychain-db");
	const path = join(dir, "recording.mobileprovision");
	try {
		const profiles = RECORDING_PROFILE_BASE64 ? [RECORDING_PROFILE_BASE64] : await widgetProfiles(api);
		const identities =
			run("security", ["find-identity", "-v", "-p", "codesigning", keychain])
				.toString()
				.match(/\b[A-F0-9]{40}\b/g) ?? [];
		const install = (profiles) => {
			for (const encoded of profiles) {
				writeFileSync(path, Buffer.from(encoded, "base64"), { mode: 0o600 });
				const plist = run("security", ["cms", "-D", "-k", keychain, "-i", path]);
				const profile = inspectProfile(plist, TEAM_ID, identities);
				if (!profile) continue;
				copyFileSync(path, join(HOME, "Library/MobileDevice/Provisioning Profiles", `${profile.uuid}.mobileprovision`));
				appendFileSync(GITHUB_ENV, `IOS_RECORDING_PROFILE_NAME=${profile.name}\n`);
				return true;
			}
			return false;
		};
		if (install(profiles)) return;
		if (!RECORDING_PROFILE_BASE64) {
			// Bind any new asset to the actual host profile and this job's isolated keychain.
			const host = readFileSync(join(dir, "profile.plist"));
			if (value(host, "Entitlements.application-identifier") !== `${TEAM_ID}.${BUNDLE_ID}`)
				throw new Error("Wrong host");
			const eligible = [];
			for (let i = 0; has(host, `DeveloperCertificates.${i}`); i++) {
				const sha = fingerprint(value(host, `DeveloperCertificates.${i}`));
				if (identities.includes(sha)) eligible.push(sha);
			}
			if (eligible.length && install(await createWidgetProfile(api, eligible))) return;
		}
		throw new Error("No matching profile");
	} catch (err) {
		const status = err.message?.match(/HTTP \d{3}/)?.[0];
		const note = `录音扩展 ${widgetId} 未取得匹配的发行描述文件${status ? ` (${status})` : ""}。请检查证书与 App Store Connect 权限，或设置 IOS_RECORDING_PROVISIONING_PROFILE_BASE64。`;
		appendFileSync(GITHUB_STEP_SUMMARY, `### ${note}\n`);
		console.log(`::error::${note}`);
		throw new Error("Recording widget required");
	}
}

export function verifyWidget(app, env) {
	const { TEAM_ID, MARKETING_VERSION, BUILD_NUMBER } = env;
	const ext = join(app, "PlugIns/RecordingWidget.appex");
	const host = join(app, "Info.plist");
	const info = join(ext, "Info.plist");
	const get = (path, key) => run("plutil", ["-extract", key, "raw", path]).toString().trim();
	const metadata = JSON.parse(run("plutil", ["-convert", "json", "-o", "-", host]));
	for (const source of [
		"AlarmKit",
		"AppleMusic",
		"Calendars",
		"CalendarsFullAccess",
		"Camera",
		"Contacts",
		"LocationWhenInUse",
		"Microphone",
		"PhotoLibrary",
		"Reminders",
		"RemindersFullAccess",
	]) {
		if (!metadata[`NS${source}UsageDescription`]?.trim()) throw new Error("Missing iOS privacy declaration");
	}
	for (const source of ["Accessibility", "AppleEvents", "AppData", "ScreenCapture"]) {
		if (`NS${source}UsageDescription` in metadata) throw new Error("Unexpected desktop privacy declaration");
	}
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
			await installWidget(
				process.env,
				appStoreConnectApi(() => tokenFromEnvironment(process.env, Buffer.from(process.env.KEY_BASE64, "base64"))),
			);
		else throw new Error("Unexpected command");
	} catch {
		console.error(
			"::error::Recording widget verification failed. Check the extension profile, distribution identity, bundle and version.",
		);
		process.exitCode = 1;
	}
}
