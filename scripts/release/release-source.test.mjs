import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const workflow = (name) => readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), "utf8");
function script(name, label) {
	const block = workflow(name).split(`      - name: ${label}\n`)[1]?.split("\n      - ")[0];
	const body = block?.split("        run: |\n")[1]?.split("\n        env:")[0];
	assert.ok(body, label);
	return body;
}

test("release checks bind the dispatch, remote main, pushed tag and platform checkout", {
	skip: process.platform === "win32",
}, (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "release-source-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
	git("init", "-qb", "main");
	git("config", "user.email", "fixture@example.invalid");
	git("config", "user.name", "Fixture");
	git("init", "--bare", "-q", "remote.git");
	git("remote", "add", "origin", join(cwd, "remote.git"));
	git("commit", "--allow-empty", "-qm", "verified");
	git("push", "-q", "origin", "main");
	const base = git("rev-parse", "HEAD");
	const env = {
		GITHUB_REF: "refs/heads/main",
		INPUT_REF: "main",
		EXPECTED_SHA: base,
		GITHUB_SHA: base,
		STABLE_ONLY: "false",
		ANDROID_ONLY: "false",
		VERSION: "0.3.26122801",
	};
	const check = (cmd, ok, override = {}) => {
		const result = spawnSync("/bin/bash", ["-e", "-c", cmd], { cwd, env: { ...env, ...override }, encoding: "utf8" });
		assert.equal(result.status === 0, ok, result.stderr + result.stdout);
	};
	const lock = script("release", "Lock verified main commit");
	check(lock, true);
	for (const override of [
		{ EXPECTED_SHA: "" },
		{ EXPECTED_SHA: "a".repeat(40) },
		{ INPUT_REF: "topic" },
		{ GITHUB_REF: "refs/heads/topic" },
		{ GITHUB_SHA: "b".repeat(40) },
	])
		check(lock, false, override);
	git("commit", "--allow-empty", "-qm", "release");
	check(lock, false);
	const sha = git("rev-parse", "HEAD");
	const tag = `v${env.VERSION}`;
	const readback = script("release", "Verify pushed release commit");
	const platforms = ["ios-release", "android-release"].map((name) => script(name, "Verify source on main"));
	const pinned = { SOURCE_TAG: tag, TARGET_SHA: sha, GITHUB_REF: `refs/tags/${tag}`, GITHUB_SHA: sha };
	for (const job of platforms) check(job, false, pinned);
	check(readback, false);
	git("push", "-q", "origin", "main");
	check(readback, false);
	git("tag", tag);
	git("push", "-q", "origin", tag);
	check(readback, true);
	for (const job of platforms) {
		check(job, true, pinned);
		check(job, true, { ...pinned, SOURCE_TAG: env.VERSION });
		check(job, true, { ...pinned, GITHUB_REF: "refs/heads/main" });
		check(job, false, { ...pinned, GITHUB_REF: "refs/heads/topic" });
		check(job, false, { ...pinned, TARGET_SHA: base });
	}
	const release = workflow("release");
	assert.ok(release.indexOf("git push --atomic") < release.indexOf("Verify pushed release commit"));
	assert.ok(release.indexOf("Verify pushed release commit") < release.indexOf("gh release create"));
});

test("Web and Windows reject a tag outside main before distribution", { skip: process.platform === "win32" }, () => {
	const stub = `gh() {
    case "$*" in
      "release view "*) echo beta ;;
      *"/commits/"*) echo "$GITHUB_SHA" ;;
      *"/compare/"*) echo "$STATUS" ;;
      *) exit 1 ;;
    esac
  }`;
	for (const [name, label] of [
		["web-deploy", "解析 tag"],
		["promote-windows-manifest", "Verify version on main"],
	]) {
		for (const status of ["identical", "ahead", "behind", "diverged", ""]) {
			const result = spawnSync("/bin/bash", ["-e", "-c", `${stub}\n${script(name, label)}`], {
				env: {
					STATUS: status,
					GITHUB_SHA: "a".repeat(40),
					GITHUB_REPOSITORY: "example/project",
					VERSION: "0.3.26122801",
					TAG: "v0.3.26122801",
					GITHUB_REF: "refs/heads/main",
					STAGE_ONLY: "false",
					GITHUB_OUTPUT: "/dev/null",
				},
				encoding: "utf8",
			});
			assert.equal(result.status === 0, ["identical", "ahead"].includes(status), name + result.stderr + result.stdout);
		}
	}
});

test("pinned beta merges only version metadata into advancing main and keeps later code off the tag", {
	skip: process.platform === "win32",
}, (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "release-pin-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
	git("init", "-qb", "main");
	git("config", "user.email", "fixture@example.invalid");
	git("config", "user.name", "Fixture");
	git("init", "--bare", "-q", "remote.git");
	git("remote", "add", "origin", join(cwd, "remote.git"));
	const commit = (file, value) => {
		writeFileSync(join(cwd, file), value);
		git("add", file);
		git("commit", "-qm", file);
		return git("rev-parse", "HEAD");
	};
	const base = commit("package.json", '{"version":"0.3.26122801"}');
	const newer = commit("feature", "next release only");
	git("push", "-q", "origin", "main");
	const env = {
		...process.env,
		INPUT_REF: "main",
		GITHUB_REF: "refs/heads/main",
		GITHUB_SHA: newer,
		EXPECTED_SHA: base,
		PINNED_BETA: "true",
		STABLE_ONLY: "false",
		ANDROID_ONLY: "false",
		VERSION: "0.3.26122802",
	};
	const run = (name, overrides = {}) =>
		spawnSync("/bin/bash", ["-e", "-c", script("release", name)], {
			cwd,
			env: { ...env, ...overrides },
			encoding: "utf8",
		});
	const lock = "Lock verified main commit";
	assert.notEqual(run(lock, { STABLE_ONLY: "true" }).status, 0);
	assert.notEqual(run(lock, { ANDROID_ONLY: "true" }).status, 0);
	assert.notEqual(run(lock, { GITHUB_SHA: base, EXPECTED_SHA: newer }).status, 0);
	const locked = run(lock);
	assert.equal(locked.status, 0, locked.stderr);
	assert.equal(git("rev-parse", "HEAD"), base);
	const release = commit("package.json", JSON.stringify({ version: env.VERSION }));
	git("tag", `v${env.VERSION}`);
	const pushed = run("推送 tag 与 main");
	assert.equal(pushed.status, 0, pushed.stderr);
	assert.equal(run("Verify pushed release commit").status, 0);
	assert.equal(git("rev-parse", "origin/main^1"), newer);
	assert.equal(git("rev-parse", "origin/main^2"), release);
	assert.equal(git("show", "origin/main:feature"), "next release only");
	assert.equal(git("show", "origin/main:package.json"), git("show", "HEAD:package.json"));
	assert.equal(git("ls-tree", "--name-only", `v${env.VERSION}`), "package.json");
	assert.notEqual(run(lock).status, 0);
});
