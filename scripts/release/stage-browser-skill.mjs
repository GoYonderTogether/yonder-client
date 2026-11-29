import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const release = "https://github.com/Tencent/BrowserSkill/releases/download/cli-v0.5.0";
const assets = {
	"macos-arm64": {
		archive: "bsk-v0.5.0-aarch64-apple-darwin.tar.gz",
		sha256: "a16b66ab9d3629045d663f645fd2c2b8f544116ac3cc9efb94b34867fcfe1756",
		binary: "bsk",
	},
	"windows-x64": {
		archive: "bsk-v0.5.0-x86_64-pc-windows-msvc.zip",
		sha256: "1bba7cd6d771df48485c396b8d5f1e06f9bc93cd648b0552013c30f90aeaaa40",
		binary: "bsk.exe",
	},
};

const [, , platform, directory, output] = process.argv;
const asset = Object.hasOwn(assets, platform) ? assets[platform] : undefined;
if (!asset || !directory || !output) {
	throw new Error("Usage: stage-browser-skill.mjs <macos-arm64|windows-x64> <staging-directory> <tauri-config>");
}

const temp = mkdtempSync(join(tmpdir(), "yonder-browser-skill-"));
try {
	const archive = join(temp, asset.archive);
	execFileSync(
		"curl",
		[
			"--fail",
			"--location",
			"--silent",
			"--show-error",
			"--max-time",
			"120",
			"--output",
			archive,
			`${release}/${asset.archive}`,
		],
		{ stdio: "inherit" },
	);
	const sha256 = createHash("sha256").update(readFileSync(archive)).digest("hex");
	if (sha256 !== asset.sha256) throw new Error(`BrowserSkill SHA-256 mismatch: ${asset.archive}`);

	const staged = resolve(directory);
	mkdirSync(staged, { recursive: true });
	// macOS and Windows supply BSD tar, which can extract both official archive formats.
	execFileSync("tar", ["-xf", archive, "-C", staged, asset.binary], { stdio: "inherit" });
	const binary = join(staged, asset.binary);
	const license = join(staged, "LICENSE");
	chmodSync(binary, 0o755);
	copyFileSync(new URL("./browser-skill.LICENSE", import.meta.url), license);
	const resources = { [binary]: `browser-skill/${asset.binary}`, [license]: "browser-skill/LICENSE" };
	writeFileSync(output, `${JSON.stringify({ bundle: { resources } }, null, 2)}\n`);
} finally {
	rmSync(temp, { recursive: true, force: true });
}
