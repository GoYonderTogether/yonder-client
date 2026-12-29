import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve("apps/desktop");
const sandbox = mkdtempSync(join(tmpdir(), "wechat-test-"));
test.after(() => rmSync(sandbox, { force: true, recursive: true }));
async function load(id) {
	const prior = process.env.YONDER_WECHAT_APP_ID;
	try {
		process.env.YONDER_WECHAT_APP_ID = id;
		return await import(`../../apps/desktop/prepare-wechat.mjs?${id}`);
	} finally {
		if (prior === undefined) delete process.env.YONDER_WECHAT_APP_ID;
		else process.env.YONDER_WECHAT_APP_ID = prior;
	}
}

test("only a configured production Android build gets OpenSDK and callback activity", async () => {
	const main = join(sandbox, "app/src/main");
	const java = join(main, "java/net/yonderbot/app");
	mkdirSync(java, { recursive: true });
	const manifest = join(main, "AndroidManifest.xml");
	const gradle = join(sandbox, "app/build.gradle.kts");
	const plugin = join(java, "YonderWechatPlugin.kt");
	const build =
		'android {\n    defaultConfig {\n        applicationId = "net.yonderbot.app"\n    }\n}\ndependencies {\n}';
	const original = "<manifest>\n    <application>\n    </application>\n</manifest>";
	writeFileSync(gradle, build);
	writeFileSync(manifest, original);
	await assert.rejects(load("invalid"), /Invalid WeChat/);
	const off = await load("");
	off.prepareWechatAndroid(sandbox, root);
	assert.equal(existsSync(plugin), false);
	const on = await load("wx" + randomBytes(8).toString("hex"));
	on.prepareWechatAndroid(sandbox, root);
	on.prepareWechatAndroid(sandbox, root);
	assert.equal(existsSync(plugin), true);
	assert.equal(readFileSync(manifest, "utf8").match(/WXEntryActivity/g)?.length, 1);
	assert.equal(readFileSync(manifest, "utf8").match(/WXPayEntryActivity/g)?.length, 1);
	assert.equal(readFileSync(gradle, "utf8").match(/wechat-sdk-android/g)?.length, 1);
	off.prepareWechatAndroid(sandbox, root);
	assert.equal(existsSync(plugin), false);
	assert.equal(readFileSync(gradle, "utf8"), build);
	assert.equal(readFileSync(manifest, "utf8"), original);
	writeFileSync(gradle, build.replace("net.yonderbot.app", "net.test.preview"));
	on.prepareWechatAndroid(sandbox, root);
	assert.equal(existsSync(plugin), false);
});

test("iOS keeps existing links and domains when adding WeChat", { skip: process.platform !== "darwin" }, async () => {
	const info = join(sandbox, "Info.plist");
	const entitlements = join(sandbox, "entitlements.plist");
	const domain = "com.apple.developer.associated-domains";
	writeFileSync(info, JSON.stringify({ CFBundleURLTypes: [{ CFBundleURLName: "recording" }] }));
	writeFileSync(entitlements, JSON.stringify({ [domain]: ["applinks:example.org"] }));
	for (const path of [info, entitlements]) execFileSync("plutil", ["-convert", "xml1", path]);
	const read = (path) => JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", path]));
	const on = await load("wx" + randomBytes(8).toString("hex"));
	on.configureWechatIos(info, entitlements);
	on.configureWechatIos(info, entitlements);
	assert.deepEqual(
		read(info).CFBundleURLTypes.map((entry) => entry.CFBundleURLName),
		["recording", "wechat"],
	);
	assert.deepEqual(read(entitlements)[domain], ["applinks:example.org", "applinks:yonderbot.net"]);
});

test("the shipped main-window ACL grants the registered WeChat commands only on supported platforms", () => {
	const read = (file) => readFileSync(join(root, "src-tauri", file), "utf8");
	const enabled = JSON.parse(read("tauri.conf.json")).app.security.capabilities;
	const commands = read("build.rs").match(
		/"yonder-wechat",\s*tauri_build::InlinedPlugin::new\(\)\.commands\(&\[([^\]]+)\]/,
	)?.[1];
	assert.ok(commands);
	const allowed = new Set();
	for (const [identifier, platforms] of [
		["mobile", ["android", "iOS"]],
		["wechat-pay", ["android"]],
	]) {
		assert.ok(enabled.includes(identifier));
		const cap = JSON.parse(read("capabilities/" + identifier + ".json"));
		assert.deepEqual(cap.windows, ["main"]);
		assert.deepEqual(cap.platforms, platforms);
		for (const permission of cap.permissions.filter((name) => name.startsWith("yonder-wechat:allow-"))) {
			const command = permission.slice("yonder-wechat:allow-".length).replaceAll("-", "_");
			assert.equal(command.startsWith("pay"), identifier === "wechat-pay");
			assert.ok(read("src/wechat.rs").includes(command));
			allowed.add(command);
		}
	}
	assert.deepEqual([...allowed].sort(), JSON.parse("[" + commands + "]").sort());
});
