// Run from a clean, pinned main checkout without signing secrets. The intermediate APK
// cannot use the updater until re-signed by internal-android-sign.mjs --shared.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { internalAndroid } from "./internal-android.mjs";
import { signingPolicy } from "./internal-android-sign.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function stageSharedPlugin(app, plan) {
	const main = join(app, "src/main");
	const manifest = join(main, "AndroidManifest.xml");
	const xml = readFileSync(manifest, "utf8");
	if (
		!/\$\{applicationId\}\.fileprovider/.test(xml) ||
		xml.split("</application>").length !== 2 ||
		xml.includes("InternalUpdateProvider") ||
		xml.includes("REQUEST_INSTALL_PACKAGES") ||
		xml.split("<application").length !== 2
	)
		throw Error("Unexpected isolated Android manifest");
	const permission = '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />';
	const provider = `<provider android:name="net.yonderbot.app.InternalUpdateProvider"
      android:authorities="\${applicationId}.internal.updates" android:exported="false" android:grantUriPermissions="true">
      <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/internal_update_paths" />
    </provider>`;
	const plugin = join(main, "java/net/yonderbot/app/UpdatePlugin.kt");
	if (!readFileSync(plugin, "utf8").includes("class UpdatePlugin(activity: Activity) : Plugin(activity)"))
		throw Error("Temporary stub expected");
	const src = readFileSync(new URL("./internal-android/UpdatePlugin.kt", import.meta.url), "utf8")
		.replace("__INTERNAL_APP__", plan.applicationId)
		.replace("__INTERNAL_ORIGIN__", plan.origin)
		.replace("__INTERNAL_CERT__", plan.updateCertificate);
	if (src.includes("__INTERNAL_")) throw Error("Incomplete internal updater");
	writeFileSync(
		join(main, "res/xml/internal_update_paths.xml"),
		'<paths><cache-path name="apk" path="internal-updates/" /></paths>',
		{ flag: "wx" },
	);
	writeFileSync(
		manifest,
		xml
			.replace("<application", `${permission}\n    <application`)
			.replace("</application>", `${provider}\n    </application>`),
	);
	writeFileSync(plugin, src);
}

function locked(revision, version) {
	const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
	const dirty = Boolean(git("status", "--porcelain"));
	if (
		git("branch", "--show-current") !== "main" ||
		git("rev-parse", "HEAD") !== revision ||
		dirty ||
		JSON.parse(readFileSync(join(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8")).version !== version
	)
		throw Error("Clean approved main revision and matching version required");
	return dirty;
}

export function buildShared(args, env = process.env) {
	const [action, commit, version] = args;
	if (
		args.length !== 3 ||
		!["plan", "build"].includes(action) ||
		!/^[a-f0-9]{40}$/.test(commit) ||
		!/^0\.(0|[1-9]\d{0,4})\.[1-9]\d{7}$/.test(version)
	)
		throw Error("Expected plan|build COMMIT VERSION");
	if (
		Object.keys(env).some((key) =>
			/^(YONDER_INTERNAL_APK_(KEY|STORE)|ANDROID_KEY|YONDER_ANDROID_KEY|TAURI_SIGNING_PRIVATE_KEY)/.test(key),
		)
	)
		throw Error("Keep signing secrets out of builds");
	const { plan } = signingPolicy(env, true);
	if (action === "plan") return { ...plan, commit, version };
	locked(commit, version);
	const folder = internalAndroid(env, false, { plan, stage: (app) => stageSharedPlugin(app, plan) });
	const dirty = locked(commit, version);
	const hash = digest(readFileSync(join(folder, "internal.apk")));
	const record = {
		platform: "android",
		host: "darwin",
		localOnly: false,
		shared: true,
		dirty,
		origin: plan.origin,
		id: plan.applicationId,
		updateCertificate: plan.updateCertificate,
		folder,
		commit,
		hash,
	};
	const data = JSON.stringify(record);
	const file = join(folder, "shared-build.json");
	writeFileSync(file, data, { mode: 0o600, flag: "wx" });
	return { file, receipt: digest(data), hash, commit, version };
}

if (import.meta.main) {
	try {
		console.log(JSON.stringify(buildShared(process.argv.slice(2))));
	} catch {
		console.error("Internal Android shared build rejected");
		process.exitCode = 1;
	}
}
