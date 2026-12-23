// Only re-sign a reviewed, clean arm64 release build. This cannot add an updater or attest a device login.
// node scripts/release/internal-android-sign.mjs [--shared] RECEIPT_JSON RECEIPT_SHA256 REVISION VERSION NEW_DIRECTORY
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { androidPlan } from "./internal-android.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const pin = (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
function requireValid(ok, reason) {
	if (!ok) throw Error(reason);
}

function file(path, limit = 512 * 1024 * 1024) {
	const stat = lstatSync(path);
	requireValid(
		realpathSync(path) === path && stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= limit,
		"Unsafe input",
	);
	return readFileSync(path);
}

export function signingPolicy(env, shared = false) {
	const plan = androidPlan({ VITE_API_BASE: env.YONDER_INTERNAL_ORIGIN, VITE_YONDER_ENVIRONMENT: "internal" });
	const debug = env.YONDER_INTERNAL_APK_DEBUG_CERT_SHA256;
	const release = env.YONDER_INTERNAL_APK_CERT_SHA256;
	const production = env.YONDER_INTERNAL_APK_PRODUCTION_CERT_SHA256?.split(",");
	requireValid(
		pin(debug) &&
			pin(release) &&
			debug !== release &&
			production?.every(pin) &&
			!production.includes(debug) &&
			!production.includes(release),
		"Independent certificate pins required",
	);
	if (shared) {
		requireValid(
			hash(plan.origin) === "7fa93f616d0dd8adde6abdd6842e0c1f094c7178f8c73e409531ae8383707ceb",
			"Incorrect shared origin",
		);
		return { plan: { ...plan, updates: true, updateCertificate: release }, debug, release };
	}
	return { plan, debug, release };
}

export function verifySource(record, manifest, apk, plan, revision, version) {
	requireValid(
		record.platform === "android" &&
			record.host === "darwin" &&
			(plan.updates
				? record.shared === true && record.localOnly === false && record.updateCertificate === plan.updateCertificate
				: record.localOnly === true && !record.shared) &&
			record.dirty === false &&
			record.origin === plan.origin &&
			record.id === plan.applicationId &&
			/^[0-9a-f]{40}$/.test(revision) &&
			record.commit === revision &&
			record.hash === hash(apk),
		"Unverified source",
	);
	requireValid(
		/^0\.(0|[1-9]\d{0,4})\.[1-9]\d{7}$/.test(version) &&
			manifest.version === version &&
			manifest.sha256 === record.hash &&
			Object.keys(manifest).length === Object.keys(plan).length + 2 &&
			Object.entries(plan).every(([key, value]) => manifest[key] === value),
		"Manifest mismatch",
	);
}

export function verifyPackage(info, cert, policy, version, debug) {
	const { applicationId } = policy.plan;
	const code = version.split(".")[2];
	const identity = `package: name='${applicationId}' versionCode='${code}' versionName='${version}'`;
	requireValid(
		info.startsWith(identity) &&
			!info.includes("application-debuggable") &&
			info.includes("REQUEST_INSTALL_PACKAGES") === policy.plan.updates &&
			(!policy.plan.updates || /^uses-permission: name='android\.permission\.REQUEST_INSTALL_PACKAGES'/m.test(info)) &&
			/^native-code: 'arm64-v8a'[ \t]*$/m.test(info),
		"Wrong APK metadata",
	);
	const pins = [...cert.matchAll(/^Signer #\d+ certificate SHA-256 digest: (\S+)$/gm)];
	requireValid(
		pins.length === 1 &&
			pins[0][0].startsWith("Signer #1 ") &&
			!cert.includes("Signer #2") &&
			pins[0][1] === (debug ? policy.debug : policy.release) &&
			/Android Debug/i.test(cert) === debug,
		"Unexpected signer",
	);
}

function sign(apk, policy, version, env) {
	const dir = mkdtempSync(join(realpathSync(tmpdir()), "internal-apk-"));
	try {
		const java = env.JAVA_HOME || "/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home";
		const sdk = env.ANDROID_HOME || join(env.HOME, "Library/Android/sdk");
		requireValid(isAbsolute(java) && isAbsolute(sdk), "Absolute SDK paths required");
		const tools = join(sdk, "build-tools/36.0.0");
		const run = (name, args, secrets = {}) =>
			execFileSync(join(name === "keytool" ? join(java, "bin") : tools, name), args, {
				cwd: dir,
				stdio: ["ignore", "pipe", "pipe"],
				encoding: "utf8",
				timeout: 60000,
				env: { HOME: dir, PATH: `${join(java, "bin")}:/usr/bin:/bin`, JAVA_HOME: java, ...secrets },
			});
		const inspect = (name, debug) =>
			verifyPackage(
				run("aapt", ["dump", "badging", name]),
				run("apksigner", ["verify", "--print-certs", name]),
				policy,
				version,
				debug,
			);
		writeFileSync(join(dir, "source.apk"), apk, { mode: 0o600, flag: "wx" });
		inspect("source.apk", true);
		const store = env.YONDER_INTERNAL_APK_KEYSTORE_BASE64;
		const STORE_PASS = env.YONDER_INTERNAL_APK_KEYSTORE_PASSWORD;
		const KEY_PASS = env.YONDER_INTERNAL_APK_KEY_PASSWORD;
		requireValid(
			store && Buffer.from(store, "base64").toString("base64") === store && STORE_PASS && KEY_PASS,
			"Missing signing material",
		);
		// A dedicated encrypted store, fixed alias. Check the actual certificate before any signing operation.
		writeFileSync(join(dir, "internal.jks"), Buffer.from(store, "base64"), { mode: 0o600, flag: "wx" });
		const cert = new X509Certificate(
			run(
				"keytool",
				[
					"-exportcert",
					"-rfc",
					"-alias",
					"yonder-internal",
					"-keystore",
					"internal.jks",
					"-storepass:env",
					"STORE_PASS",
				],
				{ STORE_PASS },
			),
		);
		requireValid(
			hash(cert.raw) === policy.release && !/Android Debug/i.test(cert.subject),
			"Wrong signing certificate",
		);
		run(
			"apksigner",
			[
				"sign",
				"--ks",
				"internal.jks",
				"--ks-key-alias",
				"yonder-internal",
				"--ks-pass",
				"env:STORE_PASS",
				"--key-pass",
				"env:KEY_PASS",
				"--out",
				"signed.apk",
				"source.apk",
			],
			{ STORE_PASS, KEY_PASS },
		);
		inspect("signed.apk", false);
		return file(join(dir, "signed.apk"));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

export function candidate(args, env = process.env) {
	const shared = args[0] === "--shared";
	if (shared) args = args.slice(1);
	const [receipt, expected, revision, version, dest] = args;
	requireValid(
		args.length === 5 &&
			pin(expected) &&
			isAbsolute(dest) &&
			resolve(dest) === dest &&
			realpathSync(dirname(dest)) === dirname(dest),
		"Invalid signing request",
	);
	const bytes = file(receipt, 16384);
	requireValid(hash(bytes) === expected, "Untrusted build receipt");
	const record = JSON.parse(bytes);
	const { folder } = record;
	requireValid(
		realpathSync(folder) === folder && /^internal-android-\w{6}$/.test(basename(folder)),
		"Invalid input directory",
	);
	const policy = signingPolicy(env, shared);
	const apk = file(join(folder, "internal.apk"));
	verifySource(record, JSON.parse(file(join(folder, "manifest.json"), 16384)), apk, policy.plan, revision, version);
	mkdirSync(dest, { mode: 0o700 });
	try {
		const signed = sign(apk, policy, version, env);
		const evidence = {
			target: "android-aarch64",
			origin: policy.plan.origin,
			applicationId: policy.plan.applicationId,
			version,
			revision,
			sha256: hash(signed),
			signature: policy.release,
			mode: "release",
			adminVerified: false,
		};
		writeFileSync(join(dest, "internal.apk"), signed, { mode: 0o600, flag: "wx" });
		writeFileSync(join(dest, "candidate.json"), JSON.stringify(evidence, null, 2), { mode: 0o600, flag: "wx" });
	} catch {
		rmSync(dest, { recursive: true, force: true });
		throw Error("Isolated APK signing failed");
	}
}

if (import.meta.main) {
	try {
		candidate(process.argv.slice(2));
		console.log("Signed candidate only. Device login and upgrade remain unverified.");
	} catch {
		console.error(
			"Internal Android candidate rejected. Check receipt, version, isolated pins and signing configuration.",
		);
		process.exitCode = 1;
	}
}
