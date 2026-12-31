// Run from a fixed clean release checkout on the target Mac. Signing is separate
// from notarization, on-device acceptance and publication. No existing .app input.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	cpSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyUpdaterSignature } from "./desktop.mjs";
import { isolatedUpdaterKey, releaseOrigin } from "./internal-desktop-key.mjs";
import { buildEnvironment, internalProductName, nativePlan } from "./internal-native.mjs";

export { isolatedUpdaterKey };

const root = fileURLToPath(new URL("../../", import.meta.url));
const desktop = join(root, "apps/desktop");
const appName = `${internalProductName}.app`;
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const requireCheck = (ok, reason) => {
	if (!ok) throw Error(reason);
};

export function releasePlan(revision, version, env) {
	const build = nativePlan("macos", { VITE_API_BASE: env.VITE_API_BASE, VITE_YONDER_ENVIRONMENT: "internal" });
	requireCheck(sha256(build.origin) === releaseOrigin, "Wrong isolated release origin");
	requireCheck(
		/^[0-9a-f]{40}$/.test(revision) && /^0\.(0|[1-9]\d{0,4})\.[1-9]\d{7}$/.test(version),
		"Invalid revision or version",
	);
	const team = env.YONDER_INTERNAL_APPLE_TEAM_ID;
	const identity = env.YONDER_INTERNAL_APPLE_CERT_SHA1;
	requireCheck(
		/^[A-Z0-9]{10}$/.test(team) && /^[A-Fa-f0-9]{40}$/.test(identity),
		"Missing Developer ID team or certificate",
	);
	const pubkey = isolatedUpdaterKey(env);
	const applicationId = build.config.identifier;
	const requirement =
		'anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "' +
		team +
		'" and certificate leaf = H"' +
		identity +
		'" and identifier "' +
		applicationId +
		'"';
	return { revision, version, build, applicationId, pubkey, identity, requirement };
}

export function checkSource(plan, git) {
	requireCheck(
		git("rev-parse", "HEAD") === plan.revision &&
			git("branch", "--show-current") === "main" &&
			git("status", "--porcelain", "--untracked-files=all") === "",
		"Expected clean main at fixed revision",
	);
}

export function checkBundle(folder, plan, run, signed) {
	requireCheck(readdirSync(folder).join() === appName, "Expected a single internal app");
	const app = join(folder, appName);
	requireCheck(lstatSync(app).isDirectory(), "Expected a real bundle directory");
	for (const entry of readdirSync(app, { recursive: true, withFileTypes: true })) {
		requireCheck(entry.isDirectory() || entry.isFile(), "Unsafe bundle entry");
	}
	const plist = join(app, "Contents/Info.plist");
	const prop = (name) => run("/usr/bin/plutil", ["-extract", name, "raw", "-o", "-", plist]);
	const bin = join(app, "Contents/MacOS/yonder-internal");
	requireCheck(
		prop("CFBundleIdentifier") === plan.applicationId &&
			prop("CFBundleDisplayName") === internalProductName &&
			prop("CFBundleExecutable") === "yonder-internal" &&
			prop("CFBundleShortVersionString") === plan.version &&
			readFileSync(bin).includes(plan.applicationId) &&
			readFileSync(bin).includes(plan.pubkey),
		"Unexpected app identity or version",
	);
	const arch = run("/usr/bin/lipo", ["-archs", bin]);
	requireCheck(arch === "arm64" || arch === "x86_64", "Expected a single supported architecture");
	run("/usr/bin/codesign", ["--verify", "--deep", "--strict", ...(signed ? [`-R=${plan.requirement}`] : []), app]);
	return arch === "arm64" ? "darwin-aarch64" : "darwin-x86_64";
}

function release([revision, version, output, ...extra], env) {
	requireCheck(
		process.platform === "darwin" && output && !extra.length,
		"Expected macOS, revision, version and new output directory",
	);
	const plan = releasePlan(revision, version, env);
	const key = env.YONDER_INTERNAL_UPDATER_PRIVATE_KEY;
	const password = env.YONDER_INTERNAL_UPDATER_PASSWORD;
	requireCheck(key && typeof password === "string", "Missing internal updater signing material");
	const base = { HOME: env.HOME, PATH: env.PATH, GIT_OPTIONAL_LOCKS: "0", COPYFILE_DISABLE: "1" };
	function run(command, args, overrides = {}) {
		try {
			return execFileSync(command, args, {
				cwd: root,
				encoding: "utf8",
				stdio: ["ignore", "pipe", "pipe"],
				maxBuffer: 32 * 1024 * 1024,
				env: { ...base, ...overrides },
			}).trim();
		} catch {
			throw Error(`Internal macOS command failed: ${basename(command)} ${basename(args[0])}`);
		}
	}
	const git = (...args) => run("/usr/bin/git", args);
	checkSource(plan, git);
	const dest = resolve(output);
	requireCheck(
		realpathSync(dirname(dest)) === dirname(dest) && !dest.startsWith(root),
		"Use a new, external directory",
	);
	mkdirSync(dest, { mode: 0o700 });
	const work = mkdtempSync(join(dest, ".work-"));
	try {
		const builds = join(desktop, ".data");
		const prior = new Set(lstatSync(builds, { throwIfNoEntry: false }) ? readdirSync(builds) : []);
		const path = run(process.execPath, [join(root, "scripts/release/internal.mjs"), "macos"], {
			...buildEnvironment(plan.build, env),
			TAURI_YONDER_INTERNAL_RELEASE: "desktop",
			TAURI_YONDER_INTERNAL_UPDATER_PUBKEY: plan.pubkey,
			TAURI_UPDATER_PUBKEY: env.TAURI_UPDATER_PUBKEY,
		})
			.split("\n")
			.at(-1);
		requireCheck(
			dirname(path) === builds &&
				/^internal-[\w-]+$/.test(basename(path)) &&
				!prior.has(basename(path)) &&
				realpathSync(path) === path,
			"Expected a fresh build",
		);
		checkSource(plan, git);
		const target = checkBundle(path, plan, run, false);
		const app = join(work, appName);
		cpSync(join(path, appName), app, { recursive: true, verbatimSymlinks: true });
		checkBundle(work, plan, run, false);
		run("/usr/bin/codesign", [
			"--force",
			"--sign",
			plan.identity,
			"--options",
			"runtime",
			"--timestamp",
			"--entitlements",
			join(desktop, "src-tauri/Entitlements.plist"),
			app,
		]);
		checkBundle(work, plan, run, true);
		const archive = join(dest, "Yonder Internal.app.tar.gz");
		run("/usr/bin/tar", ["-czf", archive, "-C", work, appName]);
		const extracted = join(work, "extracted");
		mkdirSync(extracted);
		run("/usr/bin/tar", ["-xzf", archive, "-C", extracted]);
		requireCheck(checkBundle(extracted, plan, run, true) === target, "Archive target changed");
		const artifact = readFileSync(archive);
		requireCheck(artifact.length && artifact.length <= 512 * 1024 * 1024, "Invalid archive size");
		checkSource(plan, git);
		run(
			process.execPath,
			[join(desktop, "node_modules/@tauri-apps/cli/tauri.js"), "signer", "sign", "--app-version", version, archive],
			{ TAURI_SIGNING_PRIVATE_KEY: key, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password },
		);
		const signature = verifyUpdaterSignature({
			artifact,
			version,
			pubkey: plan.pubkey,
			signature: readFileSync(`${archive}.sig`, "utf8"),
		});
		requireCheck(artifact.equals(readFileSync(archive)), "Archive changed after verification");
		checkSource(plan, git);
		const candidate = {
			target,
			origin: plan.build.origin,
			applicationId: plan.applicationId,
			revision,
			version,
			sha256: sha256(artifact),
			signature,
			mode: "release",
			adminVerified: false,
		};
		writeFileSync(join(dest, "candidate.json"), JSON.stringify(candidate, null, 2), { flag: "wx", mode: 0o600 });
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}

if (import.meta.main) {
	try {
		release(process.argv.slice(2), process.env);
		console.log("Signed macOS candidate only. Notarization, administrator access and upgrade checks remain separate.");
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
