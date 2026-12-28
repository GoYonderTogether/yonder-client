import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { build, verifyImports } from "./build-windows-nsis.mjs";

const imports = "Image has the following dependencies:\r\n    KERNEL32.dll\r\n    msvcrt.dll\r\n    ucrtbase.dll\r\n";
const target = "x86_64-pc-windows-msvc";

test("the application may use Windows system DLLs but not the separate C++ runtime", () => {
	verifyImports(imports);
	for (const dll of [
		"MSVCP140.dll",
		"msvcp140_atomic_wait.dll",
		"VCRUNTIME140_1.DLL",
		"concrt140.dll",
		"VCOMP140.DLL",
	]) {
		assert.throws(() => verifyImports(`${imports}    ${dll}\r\n`), /separate VC runtime/);
	}
	assert.throws(() => verifyImports("unrecognized output"), /import table/);
});

test("check the toolchain first and inspect the compiled x64 exe before collecting the installer", () => {
	const calls = [];
	const run = (cmd, args, options) => {
		calls.push({ cmd, args, options });
		if (cmd.endsWith("vswhere.exe")) return "C:\\Program Files\\MSVC\\dumpbin.exe\r\n";
		if (cmd === "rustc") return 'target_feature="crt-static"\r\n';
		if (cmd.endsWith("dumpbin.exe")) return imports;
	};
	const env = { "ProgramFiles(x86)": "vs", RUSTFLAGS: "-C debuginfo=0" };
	const configs = ["--config", "updater.json", "--config", "browser.json"];
	build(configs, run, env);
	assert.equal(calls.length, 4);
	assert.deepEqual(calls[1].args, ["--target", target, "-C", "target-feature=+crt-static", "--print", "cfg"]);
	assert.deepEqual(calls[2].args.slice(1), ["build", "--target", target, ...configs, "--bundles", "nsis"]);
	assert.deepEqual(calls[2].options.env.CARGO_ENCODED_RUSTFLAGS.split("\x1f"), [
		"-C",
		"debuginfo=0",
		"-C",
		"target-feature=+crt-static",
	]);
	assert.deepEqual(calls[3].args, [
		"/NOLOGO",
		"/DEPENDENTS",
		join("src-tauri", "target", target, "release", "yonder-desktop.exe"),
	]);
	assert.throws(() => build(configs, () => "", env), /dumpbin is required/);
	assert.throws(() => build(configs, () => "dumpbin.exe", env), /static CRT is unavailable/);
});

test("the unsigned Windows installer check and release use the same build and artifact directory", () => {
	for (const name of ["desktop-release", "windows-install-check"]) {
		const workflow = readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), "utf8");
		const command = "node ../../scripts/release/build-windows-nsis.mjs";
		const steps = workflow.split(/\r?\n {6}- /).filter((step) => step.includes(command));
		assert.equal(steps.length, 1, name);
		assert.match(steps[0], /^ {8}working-directory: apps\/desktop$/m);
		const run = steps[0]
			.split(/\r?\n {8}run: >-\r?\n/)[1]
			?.trim()
			.replace(/\s+/g, " ");
		// Only the release injects updater settings. Both packages include the pinned helper.
		const config = name === "desktop-release" ? ' --config "$env:RUNNER_TEMP/yonder-updater-config.json"' : "";
		assert.equal(run, `${command + config} --config "$env:RUNNER_TEMP/yonder-browser/tauri.browser.conf.json"`, name);
		assert.ok(workflow.includes(`apps/desktop/src-tauri/target/${target}/release`));
	}
});
