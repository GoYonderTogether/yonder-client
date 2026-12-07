// 本机 iOS 直装脚本的离线检查：脚本存在、可执行、参数和关键命令都还在。
// 真正跑构建和安装很慢，且需要已配对真机，所以这里只锁住「改坏了会静默装错包」的部分。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(new URL("./ios-install.sh", import.meta.url));
const script = readFileSync(scriptPath, "utf8");

test("ios-install: 只装开发签名，不碰分发证书和 TestFlight", () => {
	// 去掉注释再断言：说明文字里会提到 TestFlight，只有真正执行的命令才算数。
	const code = script
		.split("\n")
		.filter((line) => !line.trimStart().startsWith("#"))
		.join("\n");
	assert.match(code, /IOS_SIGNING_STYLE=development/);
	assert.doesNotMatch(code, /iPhone Distribution/);
	assert.doesNotMatch(code, /altool|testflight/i);
});

test("ios-install: 构建用的 Exported IPA 与安装路径一致", () => {
	assert.match(script, /gen\/apple\/build\/arm64/);
	assert.match(script, /Yonder\.ipa/);
});

test("ios-install: 构建号取版本号最后一段，避免 CFBundleVersion 超长", () => {
	assert.match(script, /build_number="\$\{version##\*\.\}"/);
	assert.match(script, /bundleVersion/);
});

test("ios-install: 设备选择排除模拟器和未开开发者模式的机器", () => {
	assert.match(script, /reality.*!= "physical"|hardware\.get\("reality"\)/);
	assert.match(script, /developerModeStatus/);
	assert.match(script, /pairingState/);
});

test("ios-install: 参数校验拒绝未知动作和未知选项", () => {
	assert.match(script, /未知动作/);
	assert.match(script, /未知参数/);
	for (const flag of ["--device", "--no-build", "--launch", "--release", "--version"]) {
		assert.ok(script.includes(flag), `缺少参数 ${flag}`);
	}
});

test("ios-install: 用 rustup 工具链而不是 Homebrew 的 cargo", () => {
	assert.match(script, /\.rustup\/toolchains/);
	assert.match(script, /aarch64-apple-ios/);
});
