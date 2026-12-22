import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("./agent-land.mjs", import.meta.url));
const env = {
	...process.env,
	GIT_CONFIG_NOSYSTEM: "1",
	GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
};

function git(cwd, ...args) {
	const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", env });
	assert.equal(result.status, 0, result.stderr);
	return result.stdout.trim();
}

function writeRel(cwd, relPath, content) {
	const abs = join(cwd, relPath);
	mkdirSync(dirname(abs), { recursive: true });
	writeFileSync(abs, content);
}

function commitFile(cwd, relPath, content, message) {
	writeRel(cwd, relPath, content);
	git(cwd, "add", "--", relPath);
	git(cwd, "commit", "-m", message);
	return git(cwd, "rev-parse", "HEAD");
}

function createRepo(t, { checkScript = "process.exit(0)" } = {}) {
	const root = mkdtempSync(join(tmpdir(), "agent-land-test-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const remote = join(root, "remote.git");
	const repo = join(root, "repo");
	git(root, "init", "--bare", "--initial-branch=main", remote);
	git(root, "init", "--initial-branch=main", repo);
	git(repo, "config", "user.email", "test@example.invalid");
	git(repo, "config", "user.name", "Agent Land Test");
	git(repo, "remote", "add", "origin", remote);
	writeRel(repo, "package.json", JSON.stringify({ name: "fixture", scripts: { check: `node -e "${checkScript}"` } }));
	writeRel(repo, "tracked.txt", "initial\n");
	git(repo, "add", "--", "package.json", "tracked.txt");
	git(repo, "commit", "-m", "base");
	git(repo, "push", "-u", "origin", "main");
	return { root, remote, repo, base: git(repo, "rev-parse", "HEAD") };
}

function runLand(cwd, args) {
	return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8", env });
}

const LANDING_SPACES = "apps/web/src/features/landing/views/landing-spaces.tsx";
const LANDING_PHRASE = "apps/web/src/features/landing/views/landing-phrase.tsx";
const LANDING_SPACES_SOURCE = [
	'import { useState } from "react";',
	'import { HeadingText } from "./landing-phrase.tsx";',
	"export function SpacesSection() {",
	'\tconst [active] = useState("portrait");',
	"\treturn <HeadingText text={active} />;",
	"}",
	"",
].join("\n");
const LANDING_PHRASE_SOURCE =
	"export function HeadingText({ text }: { text: string }) { return <span>{text}</span>; }\n";

test("fails on bffc9f9461~1 fixture when landing-spaces imports untracked landing-phrase omitted from --files", (t) => {
	const { repo } = createRepo(t);
	writeRel(repo, LANDING_SPACES, LANDING_SPACES_SOURCE);
	writeRel(repo, LANDING_PHRASE, LANDING_PHRASE_SOURCE);

	const result = runLand(repo, ["--files", LANDING_SPACES, "--message", "feat(landing): spaces", "--no-push"]);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /Import-closure preflight failed/);
	assert.ok(result.stderr.includes(LANDING_PHRASE), `expected missing path in stderr:\n${result.stderr}`);
	assert.equal(git(repo, "diff", "--cached", "--name-only"), "");
});

test("fails when a relative import target does not exist at all", (t) => {
	const { repo } = createRepo(t);
	writeRel(repo, LANDING_SPACES, LANDING_SPACES_SOURCE);

	const result = runLand(repo, ["--files", LANDING_SPACES, "--message", "feat(landing): spaces", "--dry-run"]);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /missing import target/);
	assert.ok(result.stderr.includes(LANDING_PHRASE), `expected missing path in stderr:\n${result.stderr}`);
});

test("passes when landing-phrase is included in --files", (t) => {
	const { repo } = createRepo(t);
	writeRel(repo, LANDING_SPACES, LANDING_SPACES_SOURCE);
	writeRel(repo, LANDING_PHRASE, LANDING_PHRASE_SOURCE);

	const result = runLand(repo, [
		"--files",
		LANDING_SPACES,
		LANDING_PHRASE,
		"--message",
		"feat(landing): spaces and phrase",
		"--no-push",
	]);
	assert.equal(result.status, 0, result.stderr);
	const committed = git(repo, "show", "--name-only", "--format=", "HEAD").split("\n").sort();
	assert.deepEqual(committed, [LANDING_PHRASE, LANDING_SPACES].sort());
});

test("passes when landing-phrase is already committed in HEAD", (t) => {
	const { repo } = createRepo(t);
	commitFile(repo, LANDING_PHRASE, LANDING_PHRASE_SOURCE, "feat(landing): phrase");
	writeRel(repo, LANDING_SPACES, LANDING_SPACES_SOURCE);

	const result = runLand(repo, ["--files", LANDING_SPACES, "--message", "feat(landing): spaces", "--dry-run"]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /import-closure OK for 1 file\(s\)/);
});

test("resolves extensionless, .js->.ts/.tsx, index.*, re-export, require, CSS @import, and skips deleted files", (t) => {
	const { repo } = createRepo(t);
	writeRel(repo, "src/util.ts", "export const u = 1;\n");
	writeRel(repo, "src/view.tsx", "export const View = () => null;\n");
	writeRel(repo, "src/dir/index.ts", "export const d = 2;\n");
	writeRel(repo, "src/cjs.cjs", "module.exports = {};\n");
	writeRel(repo, "src/base.css", "body { margin: 0; }\n");
	writeRel(repo, "src/app.css", '/* @import "./ghost.css"; */\n@import "./base.css";\n');
	writeRel(
		repo,
		"src/entry.ts",
		[
			'// import { nope } from "./does-not-exist";',
			'export { u } from "./util";',
			'import { View } from "./view.js";',
			'import { d } from "./dir";',
			'const c = require("./cjs");',
			'const lazy = () => import("./util.js?raw");',
			'import "./app.css";',
			"export { View, d, c, lazy };",
			"",
		].join("\n"),
	);

	const files = [
		"src/entry.ts",
		"src/util.ts",
		"src/view.tsx",
		"src/dir/index.ts",
		"src/cjs.cjs",
		"src/base.css",
		"src/app.css",
		"deleted-file.ts",
	];
	const ok = runLand(repo, ["--files", ...files, "--message", "feat: all forms", "--dry-run"]);
	assert.equal(ok.status, 0, ok.stderr);

	const missing = runLand(repo, ["--files", "src/entry.ts", "--message", "feat: missing deps", "--dry-run"]);
	assert.equal(missing.status, 1);
	for (const target of ["src/util.ts", "src/view.tsx", "src/dir/index.ts", "src/cjs.cjs", "src/app.css"]) {
		assert.ok(missing.stderr.includes(target), `expected ${target} in stderr:\n${missing.stderr}`);
	}
});

test("--dry-run leaves unrelated dirty files and index untouched", (t) => {
	const { repo, base } = createRepo(t);
	writeRel(repo, "tracked.txt", "dirty modification\n");
	writeRel(repo, "untracked.txt", "parallel work\n");
	writeRel(repo, "staged.txt", "already staged\n");
	git(repo, "add", "--", "staged.txt");
	writeRel(repo, "target.ts", "export const ok = true;\n");

	const beforeStatus = git(repo, "status", "--porcelain");
	const beforeStaged = git(repo, "diff", "--cached", "--name-only");

	const result = runLand(repo, ["--files", "target.ts", "--message", "feat: target", "--dry-run"]);
	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(repo, "rev-parse", "HEAD"), base);
	assert.equal(git(repo, "status", "--porcelain"), beforeStatus);
	assert.equal(git(repo, "diff", "--cached", "--name-only"), beforeStaged);
	assert.equal(readFileSync(join(repo, "tracked.txt"), "utf8"), "dirty modification\n");
	assert.equal(readFileSync(join(repo, "untracked.txt"), "utf8"), "parallel work\n");
});

test("refuses detached HEAD and unrelated staged files without --dry-run", (t) => {
	const { repo, base } = createRepo(t);
	writeRel(repo, "target.ts", "export const ok = true;\n");
	writeRel(repo, "other.ts", "export const other = true;\n");
	git(repo, "add", "--", "other.ts");

	const staged = runLand(repo, ["--files", "target.ts", "--message", "feat: target", "--no-push"]);
	assert.equal(staged.status, 1);
	assert.match(staged.stderr, /Unrelated staged files present/);
	assert.match(staged.stderr, /other\.ts/);

	git(repo, "reset", "--", "other.ts");
	git(repo, "checkout", "--detach", base);
	const detached = runLand(repo, ["--files", "target.ts", "--message", "feat: target", "--dry-run"]);
	assert.equal(detached.status, 1);
	assert.match(detached.stderr, /Refusing detached HEAD/);
});

test("lands directly on main, pulls rebase, pushes unless --no-push, and leaves unrelated untracked files", (t) => {
	const { root, remote, repo } = createRepo(t);
	const peer = join(root, "peer");
	git(root, "clone", remote, peer);
	git(peer, "config", "user.email", "peer@example.invalid");
	git(peer, "config", "user.name", "Peer");
	const peerSha = commitFile(peer, "remote-only.txt", "from remote\n", "remote update");
	git(peer, "push", "origin", "main");

	writeRel(repo, "untracked-parallel.txt", "keep me\n");
	writeRel(repo, "mine.ts", "export const mine = 1;\n");

	const result = runLand(repo, ["--files", "mine.ts", "--message", "feat: mine"]);
	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(remote, "rev-parse", "refs/heads/main"), git(repo, "rev-parse", "HEAD"));
	assert.equal(git(remote, "rev-parse", "HEAD^"), peerSha);
	assert.equal(git(repo, "show", "--name-only", "--format=", "HEAD"), "mine.ts");
	assert.equal(readFileSync(join(repo, "untracked-parallel.txt"), "utf8"), "keep me\n");
});
