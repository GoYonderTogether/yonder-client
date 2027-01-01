import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
	chmod,
	link,
	lstat,
	mkdir,
	mkdtemp,
	open,
	readdir,
	readFile,
	rename,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runFileOperation } from "./files.mjs";

const original = "甲\r\n乙\r\n";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const edit = (file, args, options) =>
	runFileOperation({ operation: "edit", path: file, args: { expectedHash: hash(original), ...args }, ...options });
const conflict = { ok: false, error: "conflict" };
const unix = { skip: process.platform === "win32" };

async function fixture(t) {
	const dir = await mkdtemp(path.join(os.tmpdir(), "yonder-edit-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const file = path.join(dir, "原稿.txt");
	await writeFile(file, original);
	return { dir, file };
}

// Force a change between staging the bytes and the last version check.
async function atSync(t, file, action) {
	const handle = await open(file, "r");
	const prototype = Object.getPrototypeOf(handle);
	await handle.close();
	const sync = prototype.sync;
	t.mock.method(prototype, "sync", async function () {
		await sync.call(this);
		await action();
	});
}

test("a full edit and a splice contending for one version commit exactly once", async (t) => {
	const { file, dir } = await fixture(t);
	await chmod(file, 0o750);
	const before = await lstat(file);
	const results = await Promise.all([
		edit(file, { content: "全稿" }),
		edit(file, { oldString: "乙", newString: "丙" }),
	]);
	const winner = results.findIndex((reply) => reply.ok);
	assert.notEqual(winner, -1);
	assert.deepEqual(results[1 - winner], conflict);
	const text = winner === 0 ? "全稿" : "甲\r\n丙\r\n";
	assert.equal(await readFile(file, "utf8"), text);
	assert.deepEqual(results[winner].result, {
		kind: "edit",
		path: file,
		hash: hash(text),
		...(winner ? { replacements: 1 } : {}),
	});
	const after = await lstat(file);
	assert.notEqual(after.ino, before.ino);
	assert.deepEqual([after.uid, after.gid, after.mode], [before.uid, before.gid, before.mode]);
	assert.deepEqual(await readdir(dir), [path.basename(file)]);
});

test("invalid, stale or expired edits never truncate a file", async (t) => {
	const { file, dir } = await fixture(t);
	assert.deepEqual(await edit(file, { content: "x", expectedHash: undefined }), conflict);
	assert.deepEqual(await edit(file, { content: "x", expectedHash: hash("old") }), conflict);
	assert.equal((await edit(file, {})).ok, false);
	assert.deepEqual(await edit(file, { content: "x" }, { expiresAt: new Date(0).toISOString() }), {
		ok: false,
		error: "cancelled",
	});
	assert.equal(await readFile(file, "utf8"), original);
	assert.deepEqual(await readdir(dir), [path.basename(file)]);
});

test("edits refuse read-only files, symlinks and shared inodes", unix, async (t) => {
	const { file, dir } = await fixture(t);
	const alias = path.join(dir, "alias");
	await chmod(file, 0o444);
	assert.deepEqual(await edit(file, { content: "x" }), { ok: false, error: "permission_denied" });
	await chmod(file, 0o644);
	await symlink(file, alias);
	assert.deepEqual(await edit(alias, { content: "x" }), { ok: false, error: "unsupported_file" });
	await link(file, path.join(dir, "copy"));
	assert.deepEqual(await edit(file, { content: "x" }), { ok: false, error: "unsupported_file" });
	assert.equal(await readFile(file, "utf8"), original);
});

test("a concurrent in-place edit survives even with the same byte length", async (t) => {
	const { file, dir } = await fixture(t);
	const changed = "乙\r\n甲\r\n";
	await atSync(t, file, () => writeFile(file, changed));
	assert.deepEqual(await edit(file, { content: "x" }), conflict);
	assert.equal(await readFile(file, "utf8"), changed);
	assert.deepEqual(await readdir(dir), [path.basename(file)]);
});

test("a symlink swapped in at commit cannot redirect or consume the edit", unix, async (t) => {
	const { file, dir } = await fixture(t);
	const moved = path.join(dir, "moved");
	await atSync(t, file, async () => {
		await rename(file, moved);
		await symlink(moved, file);
	});
	assert.deepEqual(await edit(file, { content: "x" }), conflict);
	assert.ok((await lstat(file)).isSymbolicLink());
	assert.equal(await readFile(moved, "utf8"), original);
	assert.equal((await readdir(dir)).length, 2);
});

test("retargeting the user's directory alias cancels the pending edit", unix, async (t) => {
	const { file, dir } = await fixture(t);
	const other = path.join(dir, "other");
	const alias = path.join(dir, "alias");
	await mkdir(other);
	await writeFile(path.join(other, path.basename(file)), original);
	await symlink(dir, alias);
	await atSync(t, file, async () => {
		await rm(alias);
		await symlink(other, alias);
	});
	assert.deepEqual(await edit(path.join(alias, path.basename(file)), { content: "x" }), conflict);
	assert.equal(await readFile(file, "utf8"), original);
	assert.equal(await readFile(path.join(other, path.basename(file)), "utf8"), original);
	assert.equal((await readdir(dir)).length, 3);
});

test("an interrupted staged write leaves the original intact and cleans up", async (t) => {
	const { file, dir } = await fixture(t);
	await atSync(t, file, () => {
		throw new Error("simulated fsync failure");
	});
	await assert.rejects(edit(file, { content: "x" }), /simulated fsync failure/);
	assert.equal(await readFile(file, "utf8"), original);
	assert.deepEqual(await readdir(dir), [path.basename(file)]);
});

test("a changed staging file cannot replace the original or generate a false receipt", async (t) => {
	const { file, dir } = await fixture(t);
	await atSync(t, file, async () => {
		const name = (await readdir(dir)).find((n) => n !== path.basename(file));
		await writeFile(path.join(dir, name), "other");
	});
	assert.deepEqual(await edit(file, { content: "x" }), conflict);
	assert.equal(await readFile(file, "utf8"), original);
	assert.deepEqual(await readdir(dir), [path.basename(file)]);
});
