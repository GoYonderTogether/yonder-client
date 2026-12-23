// Build the same x64 runtime in the unsigned installation check and the signed release.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const target = "x86_64-pc-windows-msvc";
const flags = ["-C", "target-feature=+crt-static"];

export function verifyImports(output) {
	const dlls = output
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => /^[\w.-]+\.dll$/i.test(line));
	if (!dlls.some((dll) => /^kernel32\.dll$/i.test(dll))) throw new Error("Missing Windows application import table");
	const dynamic = dlls.filter((dll) => /^(?:msvcp|vcruntime|concrt|vcomp|vccorlib|msvcr)\d/i.test(dll));
	if (dynamic.length) throw new Error(`Windows application needs a separate VC runtime: ${dynamic.join(", ")}`);
}

export function build(configs, run = execFileSync, env = process.env) {
	const vswhere = join(env["ProgramFiles(x86)"], "Microsoft Visual Studio", "Installer", "vswhere.exe");
	const dumpbin = run(
		vswhere,
		[
			"-utf8",
			"-latest",
			"-products",
			"*",
			"-requires",
			"Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
			"-find",
			"VC/Tools/MSVC/**/bin/Hostx64/x64/dumpbin.exe",
		],
		{ encoding: "utf8" },
	)
		.trim()
		.split(/\r?\n/)[0];
	if (!dumpbin) throw new Error("Visual Studio x64 dumpbin is required");
	const cfg = run("rustc", ["--target", target, ...flags, "--print", "cfg"], { encoding: "utf8" });
	if (!/^target_feature="crt-static"$/m.test(cfg)) throw new Error("MSVC static CRT is unavailable");

	// Explicit --target keeps these flags off host build scripts and procedural macros.
	// Cargo passes crt-static to cc and to meeting-recorder's pinned win-x64-mt selection.
	const previous = env.CARGO_ENCODED_RUSTFLAGS ?? env.RUSTFLAGS?.trim().split(/\s+/).join("\x1f");
	const encoded = [previous, ...flags].filter(Boolean).join("\x1f");
	run(
		process.execPath,
		["node_modules/@tauri-apps/cli/tauri.js", "build", "--target", target, ...configs, "--bundles", "nsis"],
		{
			env: { ...env, CARGO_ENCODED_RUSTFLAGS: encoded },
			stdio: "inherit",
		},
	);

	// Inspect the packaged application input, not the 32-bit NSIS bootstrapper.
	const binary = join("src-tauri", "target", target, "release", "yonder-desktop.exe");
	verifyImports(run(dumpbin, ["/NOLOGO", "/DEPENDENTS", binary], { encoding: "utf8" }));
	console.log("Verified x64 application imports without a separately installed VC runtime.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) build(process.argv.slice(2));
