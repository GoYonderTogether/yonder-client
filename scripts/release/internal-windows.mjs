// Windows-only NSIS candidate. Run from a dedicated, clean checkout:
// node scripts/release/internal-windows.mjs <full revision> <version> <new external directory>
// Require Authenticode and isolated updater signatures before device acceptance.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	constants,
	copyFileSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { verifyUpdaterSignature } from "./desktop.mjs";
import { checkSource, isolatedUpdaterKey } from "./internal-macos-release.mjs";
import { buildEnvironment, nativePlan } from "./internal-native.mjs";

const root = resolve(import.meta.dirname, "../..");
const desktop = join(root, "apps/desktop");
const resources = ["artifact-scripts", "qq-mail"];
const appName = "yonder-internal.exe";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function windowsPlan(env, revision, version, arch) {
	assert.match(revision, /^[a-f0-9]{40}$/);
	assert.match(version, /^0\.(0|[1-9]\d{0,4})\.[1-9]\d{7}$/);
	assert(Number(version.split(".")[1]) <= 65535);
	assert(arch === "x64" || arch === "arm64");
	const plan = nativePlan("windows", {
		VITE_YONDER_ENVIRONMENT: "internal",
		VITE_API_BASE: env.VITE_API_BASE,
	});
	assert(plan.origin.startsWith("https://"));
	if (env.YONDER_INTERNAL_ORIGIN) assert.equal(env.YONDER_INTERNAL_ORIGIN, plan.origin);
	const pubkey = isolatedUpdaterKey(env);
	const pin = env.YONDER_INTERNAL_WINDOWS_CERT_SHA256;
	assert.match(pin, /^[a-f0-9]{64}$/);
	// Use "unsigned" only for an explicitly unsigned online channel. Internal signing remains mandatory.
	const production =
		env.YONDER_INTERNAL_WINDOWS_PRODUCTION_CERT_SHA256 === "unsigned" && !env.WINDOWS_SIGNING_CERTIFICATE_THUMBPRINT
			? []
			: env.YONDER_INTERNAL_WINDOWS_PRODUCTION_CERT_SHA256?.split(",");
	assert(
		production?.every((p) => /^[a-f0-9]{64}$/.test(p)) && !production.includes(pin),
		"Distinct production and internal signer pins required",
	);
	const thumbprint = env.YONDER_INTERNAL_WINDOWS_CERT_THUMBPRINT;
	assert.match(thumbprint, /^[a-fA-F0-9]{40}$/);
	assert.notEqual(thumbprint.toLowerCase(), env.WINDOWS_SIGNING_CERTIFICATE_THUMBPRINT?.toLowerCase());
	const timestamp = new URL(env.YONDER_INTERNAL_WINDOWS_TIMESTAMP_URL);
	assert(
		timestamp.protocol === "https:" &&
			!timestamp.username &&
			!timestamp.password &&
			!timestamp.search &&
			!timestamp.hash,
	);
	const config = {
		...plan.config,
		version,
		mainBinaryName: "yonder-internal",
		bundle: {
			active: true,
			targets: ["nsis"],
			createUpdaterArtifacts: false,
			windows: {
				certificateThumbprint: thumbprint,
				digestAlgorithm: "sha256",
				timestampUrl: timestamp.href,
				tsp: true,
				allowDowngrades: false,
				nsis: { installMode: "currentUser", installerHooks: "nsis/verify-authenticode.nsh" },
			},
		},
	};
	return {
		...plan,
		config,
		pubkey,
		pin,
		revision,
		version,
		target: arch === "x64" ? "windows-x86_64" : "windows-aarch64",
	};
}

function peOffset(bytes) {
	assert(bytes.length >= 64 && bytes.readUInt16LE() === 0x5a4d, "Expected PE image");
	const offset = bytes.readUInt32LE(60);
	assert(offset >= 64 && offset + 24 <= bytes.length && bytes.readUInt32LE(offset) === 0x4550, "Invalid PE header");
	return offset;
}

// NSIS places its firstheader (flags, signature, lengths) after the PE sections.
// Neither a .exe extension nor a valid Authenticode signature identifies an installer.
export function checkNsis(bytes) {
	const pe = peOffset(bytes);
	const sections = bytes.readUInt16LE(pe + 6);
	const table = pe + 24 + bytes.readUInt16LE(pe + 20);
	assert(sections > 0 && sections <= 96 && table + sections * 40 <= bytes.length);
	let end = table + sections * 40;
	for (let i = 0; i < sections; i++) {
		const offset = table + i * 40;
		end = Math.max(end, bytes.readUInt32LE(offset + 20) + bytes.readUInt32LE(offset + 16));
	}
	const pos = Math.ceil(end / 512) * 512;
	assert(
		pos + 28 <= bytes.length &&
			bytes.readUInt32LE(pos + 4) === 0xdeadbeef &&
			bytes.toString("latin1", pos + 8, pos + 20) === "NullsoftInst" &&
			!(bytes.readUInt32LE(pos) & 1),
		"Expected NSIS installer",
	);
	const length = bytes.readUInt32LE(pos + 24);
	assert(length > 28 && pos + length <= bytes.length && bytes.readUInt32LE(pos + 20) > 0, "Invalid NSIS payload");
}

export function checkSigned(info, plan) {
	assert(
		info.valid === true &&
			info.timestamp === true &&
			info.debug === false &&
			info.pin === plan.pin &&
			info.name === plan.config.productName &&
			info.version === plan.version,
		"Invalid internal Windows signature or version",
	);
}

export function checkInternalBinary(bytes, plan) {
	assert(bytes.includes(plan.config.identifier), "Missing isolated application ID");
	assert(bytes.includes(plan.pubkey), "Missing isolated updater public key");
}

export function releaseOverrides(env) {
	return {
		TAURI_YONDER_INTERNAL_RELEASE: "desktop",
		TAURI_YONDER_INTERNAL_UPDATER_PUBKEY: isolatedUpdaterKey(env),
		TAURI_UPDATER_PUBKEY: env.TAURI_UPDATER_PUBKEY,
	};
}

export function updaterSignerEnv(env) {
	assert(!env.TAURI_SIGNING_PRIVATE_KEY && !env.TAURI_SIGNING_PRIVATE_KEY_PATH, "Remove online signing inputs");
	const key = env.YONDER_INTERNAL_UPDATER_PRIVATE_KEY;
	const password = env.YONDER_INTERNAL_UPDATER_PASSWORD;
	assert(
		typeof key === "string" && key.trim() && typeof password === "string",
		"Missing isolated updater signing material",
	);
	return { TAURI_SIGNING_PRIVATE_KEY: key, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password };
}

export function signUpdater(installer, artifact, plan, env, run) {
	const sidecar = `${installer}.sig`;
	assert(!lstatSync(sidecar, { throwIfNoEntry: false }));
	assert(artifact.equals(readFileSync(installer)));
	run(
		process.execPath,
		[
			join(desktop, "node_modules/@tauri-apps/cli/tauri.js"),
			"signer",
			"sign",
			"--app-version",
			plan.version,
			installer,
		],
		updaterSignerEnv(env),
	);
	const stat = lstatSync(sidecar);
	assert(stat.isFile() && stat.nlink === 1 && stat.size <= 4096);
	const signature = verifyUpdaterSignature({
		artifact,
		version: plan.version,
		pubkey: plan.pubkey,
		signature: readFileSync(sidecar, "utf8"),
	});
	assert(artifact.equals(readFileSync(installer)), "Installer changed after verification");
	return signature;
}

let phase = "preflight";
function build(revision, version, destination) {
	assert.equal(process.platform, "win32", "Windows signing host required");
	const plan = windowsPlan(process.env, revision, version, process.arch);
	assert.equal(plan.config.identifier, "dev.yonder.desktop.internal.x7fa93f616d0dd8ad", "Unapproved isolated origin");
	assert.equal(sha(plan.origin), "7fa93f616d0dd8adde6abdd6842e0c1f094c7178f8c73e409531ae8383707ceb");
	updaterSignerEnv(process.env);
	const dest = resolve(destination);
	const rel = relative(root, dest);
	assert(
		realpathSync(dirname(dest)) === dirname(dest) &&
			(isAbsolute(rel) || rel.startsWith("..\\")) &&
			!lstatSync(dest, { throwIfNoEntry: false }),
		"Use a new external directory",
	);
	const env = { ...buildEnvironment(plan, process.env), GIT_OPTIONAL_LOCKS: "0" };
	const run = (file, args, extra = {}) =>
		execFileSync(file, args, {
			cwd: desktop,
			env: { ...env, ...extra },
			encoding: "utf8",
			maxBuffer: 16 * 1024 * 1024,
			stdio: ["ignore", "pipe", "pipe"],
		}).trim();
	const git = (...args) => run("git", args);
	const clean = () => checkSource(plan, git);
	clean();
	const source = JSON.parse(readFileSync(join(desktop, "src-tauri/tauri.conf.json"), "utf8"));
	assert.equal(source.version, version);
	assert.deepEqual(source.bundle.resources, { "../artifact-scripts/": "artifact-scripts/", "../qq-mail/": "qq-mail/" });
	const ps = join(env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
	const inspect = (script, extra) =>
		run(
			ps,
			[
				"-NoProfile",
				"-NonInteractive",
				"-Command",
				"[Console]::OutputEncoding=[Text.Encoding]::UTF8;$ErrorActionPreference='Stop';function Pin($c){[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($c.RawData)).Replace('-','').ToLowerInvariant()};" +
					script,
			],
			extra,
		);
	phase = "certificate";
	const signTool = inspect(
		`
	$c=Get-Item -LiteralPath ("Cert:\\CurrentUser\\My\\"+$env:THUMB)
	if(!$c.HasPrivateKey -or (Pin $c) -ne $env:PIN){exit 1}
	$kits=Get-ItemPropertyValue -LiteralPath 'HKLM:\\SOFTWARE\\Microsoft\\Windows Kits\\Installed Roots' -Name KitsRoot10
	(Get-ChildItem -Path (Join-Path $kits 'bin/*/x64/signtool.exe') -File|Sort-Object FullName -Descending|Select-Object -First 1).FullName
	`,
		{ THUMB: plan.config.bundle.windows.certificateThumbprint, PIN: plan.pin },
	);
	assert(isAbsolute(signTool) && basename(signTool).toLowerCase() === "signtool.exe");
	// Only accept the output just built by the isolated driver. No arbitrary EXE input.
	phase = "portable build";
	const builds = join(desktop, ".data");
	const prior = new Set(lstatSync(builds, { throwIfNoEntry: false }) ? readdirSync(builds) : []);
	const portable = run(
		process.execPath,
		[join(import.meta.dirname, "internal.mjs"), "windows"],
		releaseOverrides(process.env),
	)
		.split(/\r?\n/)
		.at(-1);
	assert(
		dirname(portable) === builds &&
			realpathSync(portable) === portable &&
			!prior.has(basename(portable)) &&
			/^internal-[\w-]+$/.test(basename(portable)) &&
			lstatSync(portable).isDirectory(),
	);
	assert.deepEqual(readdirSync(portable).sort(), [...resources, appName]);
	phase = "portable verification";
	const executable = join(portable, appName);
	assert(lstatSync(executable).isFile());
	const bytes = readFileSync(executable);
	assert.equal(bytes.readUInt16LE(peOffset(bytes) + 4), process.arch === "x64" ? 0x8664 : 0xaa64);
	checkInternalBinary(bytes, plan);
	// Tauri reads resources from the checkout again. Reject stale or ignored files.
	for (const dir of resources) {
		const tracked = git("ls-files", "-z", "--", dir).split("\0").filter(Boolean).sort();
		assert(tracked.length > 0);
		for (const base of [desktop, portable]) {
			assert(lstatSync(join(base, dir)).isDirectory());
			const files = readdirSync(join(base, dir), { recursive: true, withFileTypes: true });
			assert(files.every((f) => f.isFile() || f.isDirectory()));
			const names = files
				.filter((f) => f.isFile())
				.map((f) =>
					join(f.parentPath, f.name)
						.slice(base.length + 1)
						.replaceAll("\\", "/"),
				)
				.sort();
			assert.deepEqual(names, tracked);
		}
		for (const name of tracked) assert(readFileSync(join(portable, name)).equals(readFileSync(join(desktop, name))));
	}
	clean();
	mkdirSync(dest, { mode: 0o700 });
	const stage = mkdtempSync(join(dest, ".work-"));
	try {
		const release = join(stage, "release");
		mkdirSync(release);
		const app = join(release, appName);
		copyFileSync(executable, app);
		phase = "NSIS bundle";
		run(
			process.execPath,
			[
				join(desktop, "node_modules/@tauri-apps/cli/tauri.js"),
				"bundle",
				"--ci",
				"--bundles",
				"nsis",
				"--features",
				"internal-admin",
				"--config",
				JSON.stringify(plan.config),
			],
			{ CARGO_TARGET_DIR: stage, TAURI_WINDOWS_SIGNTOOL_PATH: signTool },
		);
		const output = join(release, "bundle/nsis");
		const names = readdirSync(output).filter((n) => n.endsWith(".exe"));
		assert.equal(names.length, 1);
		const installer = join(output, names[0]);
		phase = "Authenticode";
		for (const path of [app, installer]) {
			assert(lstatSync(path).isFile());
			run(signTool, ["verify", "/pa", "/tw", path]);
			checkSigned(
				JSON.parse(
					inspect(
						`
		$s=Get-AuthenticodeSignature -LiteralPath $env:FILE
		$v=(Get-Item -LiteralPath $env:FILE).VersionInfo
		@{pin=(Pin $s.SignerCertificate);valid=($s.Status -eq 'Valid' -and $s.SignatureType -eq 'Authenticode');timestamp=($null -ne $s.TimeStamperCertificate);debug=$v.IsDebug;name=$v.ProductName;version=$v.ProductVersion}|ConvertTo-Json -Compress
		`,
						{ FILE: path },
					),
				),
				plan,
			);
		}
		checkInternalBinary(readFileSync(app), plan);
		assert(lstatSync(installer).size <= 512 * 1024 * 1024);
		phase = "NSIS verification";
		const payload = readFileSync(installer);
		checkNsis(payload);
		clean();
		phase = "isolated updater";
		const signature = signUpdater(installer, payload, plan, process.env, run);
		const archive = join(dest, basename(installer));
		copyFileSync(installer, archive, constants.COPYFILE_EXCL);
		assert(payload.equals(readFileSync(archive)), "Signed installer changed during staging");
		writeFileSync(`${archive}.sig`, signature, { flag: "wx", mode: 0o600 });
		clean();
		const candidate = {
			target: plan.target,
			origin: plan.origin,
			applicationId: plan.config.identifier,
			revision,
			version,
			sha256: sha(payload),
			signature,
			mode: "release",
			adminVerified: false,
		};
		writeFileSync(join(dest, "candidate.json"), JSON.stringify(candidate, null, 2), { flag: "wx" });
		console.log(
			JSON.stringify({
				installer: archive,
				sha256: candidate.sha256,
				target: plan.target,
				version,
				adminVerified: false,
			}),
		);
	} finally {
		rmSync(stage, { recursive: true, force: true });
	}
}

if (import.meta.main) {
	try {
		assert.equal(process.argv.length, 5);
		build(...process.argv.slice(2));
	} catch {
		console.error(`Windows internal candidate rejected during ${phase}`);
		process.exitCode = 1;
	}
}
