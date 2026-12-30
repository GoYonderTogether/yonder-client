import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { devNull } from "node:os";
import test from "node:test";
import { APK_OBJECT, buildManifest, LATEST_OBJECT, sha256, versionedApkPath } from "./android.mjs";
import { promoteNative } from "./promote-native.mjs";

const version = "0.3.26112412";
const apk = Buffer.from("signed apk");
const manifest = buildManifest({ version, versionCode: 26112412, apk });
const digest = `sha256:${sha256(apk)}`;
const workflow = readFileSync(new URL("../../.github/workflows/promote-android-manifest.yml", import.meta.url), "utf8");

test("Android-only promotion verifies the release asset, versioned APK and fixed alias in order", async () => {
	for (const scenario of [
		{ success: true },
		{ digest: "" },
		{ digest: `sha256:${"a".repeat(64)}` },
		{ live: { version: "0.3.26112413", versionCode: 26112413 } },
		{ live: { ...manifest, notes: "different" } },
		{ live: { version: "0.3.26112411", versionCode: 26112414 } },
		{ bad: versionedApkPath(version) },
		{ bad: APK_OBJECT },
	]) {
		const writes = [];
		const reads = [];
		const body = Buffer.from(JSON.stringify(manifest));
		const promotion = promoteNative({
			version,
			androidOnly: true,
			apkDigest: scenario.digest ?? digest,
			transport: {
				async getObject({ key }) {
					reads.push(key);
					if (key === LATEST_OBJECT) return scenario.live ? Buffer.from(JSON.stringify(scenario.live)) : null;
					return body;
				},
				async getPublicReleaseObject(key) {
					reads.push(key);
					return key === scenario.bad ? Buffer.from("wrong") : apk;
				},
				async putObject({ key, copyFrom, body }) {
					writes.push([key, copyFrom ?? body]);
				},
			},
		});
		if (scenario.success) await promotion;
		else await assert.rejects(promotion, /APK|回退/);
		assert.ok(reads.every((key) => /^(beta\/)?android\//.test(key)));
		const expected = [];
		if (scenario.success || scenario.bad === APK_OBJECT) expected.push([APK_OBJECT, versionedApkPath(version)]);
		if (scenario.success) expected.push([LATEST_OBJECT, body]);
		assert.deepEqual(writes, expected);
	}
});

test("only a signed, CI-approved Android draft on main may advance", { skip: process.platform === "win32" }, () => {
	assert.match(workflow, /if: github.ref == 'refs\/heads\/main'/);
	assert.match(workflow, /group: stable-release/);
	assert.match(workflow, /androidOnly: true/);
	assert.doesNotMatch(workflow, /gh release edit|deploy|testflight|desktop\//i);
	const check = workflow.split("        run: |\n")[1].split("\n      - name:")[0];
	const sha = "a".repeat(40);
	const stub = `
		git() {
			if [[ "$1" == rev-parse ]]; then echo "$SHA"; else [[ "$1" == merge-base && "$BLOCK" != ancestry ]]; fi
		}
		node() { [[ "$*" == "scripts/release/ci-status.mjs --sha $SHA" && "$BLOCK" != ci ]]; }
		gh() {
			case "$*" in
				"api "*"/actions/workflows/android-release.yml/runs?"*) echo "$RUNS" ;;
				"release view v$VERSION "*) echo "$RELEASE" ;;
				*) exit 1 ;;
			esac
		}
	`;
	for (const block of ["", "ancestry", "ci", "wrongSha", "wrongTag", "failure", "beta", "missingDigest"]) {
		const run = {
			head_sha: block === "wrongSha" ? "b".repeat(40) : sha,
			head_branch: block === "wrongTag" ? "main" : `v${version}`,
			conclusion: block === "failure" ? "failure" : "success",
		};
		const release = {
			isDraft: true,
			isPrerelease: block === "beta",
			assets: [{ name: "yonder-android.apk", size: apk.length, digest: block === "missingDigest" ? null : digest }],
		};
		const result = spawnSync("/bin/bash", ["-c", stub + check], {
			encoding: "utf8",
			env: {
				PATH: process.env.PATH,
				GITHUB_REPOSITORY: "example/project",
				GITHUB_ENV: devNull,
				VERSION: version,
				SHA: sha,
				BLOCK: block,
				RUNS: JSON.stringify({ workflow_runs: [run] }),
				RELEASE: JSON.stringify(release),
			},
		});
		assert.equal(result.status === 0, !block, block + result.stderr);
	}
});
