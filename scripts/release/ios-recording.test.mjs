import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { inspectProfile, installWidget, widgetProfiles } from "./ios-recording.mjs";

const mac = { skip: process.platform !== "darwin" };
const bundle = "net.yonderbot.app";
const id = `${bundle}.recording`;
const team = "TESTTEAM01";
const cert = createHash("sha1").update("abc").digest("hex").toUpperCase();
const uuid = "11111111-2222-3333-4444-555555555555";
const plist = (body) => `<?xml version="1.0"?><plist version="1.0"><dict>${body}</dict></plist>`;
const str = (key, value) => `<key>${key}</key><string>${value}</string>`;
const entitlements = (app) =>
	str("application-identifier", `${team}.${app}`) + str("com.apple.developer.team-identifier", team);
const profile = (app = id, extra = "") =>
	plist(`
${str("Name", "Synthetic Widget")}${str("UUID", uuid)}
<key>Platform</key><array><string>iOS</string></array>
<key>TeamIdentifier</key><array><string>${team}</string></array>
<key>DeveloperCertificates</key><array><data>YWJj</data></array>
<key>ExpirationDate</key><date>2050-01-01T00:00:00Z</date>
<key>Entitlements</key><dict>${entitlements(app)}<key>get-task-allow</key><false/></dict>
${extra}`);
function fixture(t) {
	const root = mkdtempSync(join(tmpdir(), "recording-profile-"));
	t.after(() => rmSync(root, { force: true, recursive: true }));
	const profiles = join(root, "Library/MobileDevice/Provisioning Profiles");
	mkdirSync(profiles, { recursive: true });
	mkdirSync(join(root, "yonder-signing"));
	const env = {
		HOME: root,
		RUNNER_TEMP: root,
		GITHUB_ENV: join(root, "env"),
		GITHUB_STEP_SUMMARY: join(root, "summary"),
		BUNDLE_ID: bundle,
		TEAM_ID: team,
		BUILD_NUMBER: "123",
		MARKETING_VERSION: "1.2.3",
		PATH: `${root}:/usr/bin:/bin`,
	};
	const run = (...args) =>
		spawnSync(process.execPath, [fileURLToPath(new URL("./ios-recording.mjs", import.meta.url)), ...args], {
			env,
			encoding: "utf8",
		});
	return { root, profiles, env, run };
}

test("profile discovery scopes the bundle, follows its pages and ignores developer and invalid profiles", async () => {
	const make = (content, extra = {}) => ({
		attributes: {
			profileType: "IOS_APP_STORE",
			profileState: "ACTIVE",
			profileContent: content,
			expirationDate: "2050-01-01",
			...extra,
		},
	});
	const out = await widgetProfiles(async (_, path) => {
		if (path.startsWith("/v1/bundleIds?")) {
			assert.ok(path.includes(`filter[identifier]=${id}`));
			return { data: [{ id: "abc", attributes: { identifier: id } }] };
		}
		assert.ok(path.startsWith("/v1/bundleIds/abc/profiles?"));
		if (path.endsWith("?cursor=page2")) return { data: [make("eligible")] };
		return {
			data: [
				make("dev", { profileType: "IOS_APP_DEVELOPMENT" }),
				make("invalid", { profileState: "INVALID" }),
				make("expired", { expirationDate: "2000-01-01" }),
			],
			links: { next: "https://api.appstoreconnect.apple.com/v1/bundleIds/abc/profiles?cursor=page2" },
		};
	});
	assert.deepEqual(out, ["eligible"]);
	await assert.rejects(widgetProfiles(async () => ({ data: [{ id: "wrong", attributes: { identifier: bundle } }] })));
});

test("unavailable profile warns in ordinary builds, stops a required build and never borrows next", async (t) => {
	const { env } = fixture(t);
	const output = t.mock.method(console, "log", () => {});
	await installWidget(env, async () => {
		throw new Error("HTTP 403 private detail");
	});
	const report = readFileSync(env.GITHUB_STEP_SUMMARY, "utf8");
	assert.match(report, /不含灵动岛.*\n.*403/);
	assert.doesNotMatch(report, /private detail/);
	assert.match(output.mock.calls[0].arguments[0], /^::warning::/);
	await assert.rejects(installWidget({ ...env, REQUIRE_RECORDING_WIDGET: "true" }, async () => []));
	assert.match(output.mock.calls[1].arguments[0], /^::error::/);
	await assert.rejects(installWidget({ ...env, BUNDLE_ID: "net.yonderbot.ios" }, async () => []));
});

test("widget requires matching team, certificate, bundle, scope, platform and expiry", mac, () => {
	const inspect = (text) => inspectProfile(text, team, [cert]);
	assert.deepEqual(inspect(profile()), { name: "Synthetic Widget", uuid });
	for (const bad of [
		profile(bundle),
		profile().replaceAll(team, "OTHERTEAM1"),
		profile().replace("2050", "2001"),
		profile().replace("iOS", "macOS"),
		profile(id, "<key>ProvisionedDevices</key><array/>"),
		profile().replace("<false/>", "<true/>"),
	])
		assert.equal(inspect(bad), null);
	assert.equal(inspectProfile(profile(), team, []), null);
});

test("workflow installs only an eligible sidecar and checks archived and exported extension identity", mac, (t) => {
	const { root, env, run, profiles } = fixture(t);
	writeFileSync(
		join(root, "security"),
		`#!/bin/sh
 if [ "$1" = cms ];then cat "$6";else echo ${cert};fi
`,
		{ mode: 0o700 },
	);
	env.RECORDING_PROFILE_BASE64 = Buffer.from(profile(bundle)).toString("base64");
	assert.notEqual(run("install").status, 0);
	env.RECORDING_PROFILE_BASE64 = Buffer.from(profile()).toString("base64");
	assert.equal(run("install").status, 0);
	assert.equal(readFileSync(env.GITHUB_ENV, "utf8"), "IOS_RECORDING_PROFILE_NAME=Synthetic Widget\n");
	assert.equal(readFileSync(join(profiles, `${uuid}.mobileprovision`), "utf8"), profile());
	const ext = join(root, "PlugIns/RecordingWidget.appex");
	mkdirSync(ext, { recursive: true });
	const write = (file, s) => writeFileSync(file, plist(s));
	const check = () => run("verify", root).status;
	const host = join(root, "Info.plist");
	const info = join(ext, "Info.plist");
	const signed = join(ext, "signature.plist");
	const properties = `<key>NSSupportsLiveActivities</key><true/><key>CFBundleURLTypes</key><array><dict><key>CFBundleURLSchemes</key><array><string>${id}</string></array></dict></array>`;
	write(host, properties);
	assert.notEqual(check(), 0);
	writeFileSync(
		join(root, "codesign"),
		'#!/bin/sh\nif [ "$1" = --verify ];then exit 0; fi\ncat "$5/signature.plist"\n',
		{ mode: 0o700 },
	);
	const valid =
		str("CFBundleIdentifier", id) +
		str("CFBundleShortVersionString", "1.2.3") +
		str("CFBundleVersion", "123") +
		`<key>NSExtension</key><dict>${str("NSExtensionPointIdentifier", "com.apple.widgetkit-extension")}</dict>`;
	write(info, valid);
	write(signed, entitlements(id));
	assert.equal(check(), 0);
	write(info, valid.replace("123", "111"));
	assert.notEqual(check(), 0);
	write(info, valid);
	write(host, properties.replace(id, "wrong"));
	assert.notEqual(check(), 0);
	write(host, properties);
	write(signed, entitlements(bundle));
	assert.notEqual(check(), 0);
});
