import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkArchitectureMap } from "./check-architecture-map.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("../", import.meta.url)));

test("passes on current HEAD", () => {
	const { workspaces, errors } = checkArchitectureMap(REPO_ROOT);
	assert.ok(workspaces.length >= 10);
	assert.deepEqual(errors, []);
});

test("fails when a workspace package is missing from docs/architecture.md", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "yonder-arch-map-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	mkdirSync(join(dir, "docs"), { recursive: true });
	writeFileSync(
		join(dir, "package.json"),
		JSON.stringify({ workspaces: ["apps/web", "packages/protocol", "packages/new-pkg"] }),
	);
	writeFileSync(join(dir, "docs/architecture.md"), "```text\napps/web\npackages/protocol\n```\n");
	const { errors } = checkArchitectureMap(dir);
	assert.equal(errors.length, 1);
	assert.match(errors[0], /packages\/new-pkg/);
});

test("fails when docs/architecture.md map lists a stale workspace", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "yonder-arch-map-stale-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	mkdirSync(join(dir, "docs"), { recursive: true });
	writeFileSync(join(dir, "package.json"), JSON.stringify({ workspaces: ["apps/web"] }));
	writeFileSync(join(dir, "docs/architecture.md"), "```text\napps/web\npackages/deleted-pkg\n```\n");
	const { errors } = checkArchitectureMap(dir);
	assert.equal(errors.length, 1);
	assert.match(errors[0], /packages\/deleted-pkg/);
});
