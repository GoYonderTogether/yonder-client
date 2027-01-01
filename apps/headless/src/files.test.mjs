import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runFileOperation } from "./files.mjs";

async function tempDir(t) {
	const dir = await mkdtemp(path.join(os.tmpdir(), "yonder-headless-create-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	return dir;
}

const create = (file, content) => runFileOperation({ operation: "create", path: file, args: { content } });
const exists = { ok: false, error: "already_exists" };

test("two simultaneous creates of one draft produce one matching receipt and one conflict", async (t) => {
	const file = path.join(await tempDir(t), "草稿.txt");
	const inputs = ["初稿甲", "初稿乙"];
	const replies = await Promise.all(inputs.map((content) => create(file, content)));
	assert.equal(replies.filter((reply) => reply.ok).length, 1);
	const winner = replies.findIndex((reply) => reply.ok);
	assert.deepEqual(replies[1 - winner], exists);
	assert.equal(await readFile(file, "utf8"), inputs[winner]);
	assert.deepEqual(replies[winner].result, {
		kind: "create",
		path: file,
		hash: createHash("sha256").update(inputs[winner]).digest("hex"),
	});
});

test("create preserves existing files and directories and leaves edits subject to the expected hash", async (t) => {
	const dir = await tempDir(t);
	const file = path.join(dir, "子目录", "记录.txt");
	const first = await create(file, "初稿");
	assert.equal(first.ok, true);
	assert.deepEqual(await create(file, "覆盖"), exists);
	assert.deepEqual(await create(dir, "覆盖"), exists);
	assert.ok((await stat(dir)).isDirectory());
	const edit = (expectedHash) =>
		runFileOperation({ operation: "edit", path: file, args: { content: "修订", expectedHash } });
	assert.deepEqual(await edit("0".repeat(64)), { ok: false, error: "conflict" });
	assert.equal(await readFile(file, "utf8"), "初稿");
	assert.equal((await edit(first.result.hash)).ok, true);
	assert.equal(await readFile(file, "utf8"), "修订");
});

test("failure to create a parent directory leaves the blocking file untouched", async (t) => {
	const parent = path.join(await tempDir(t), "occupied");
	await writeFile(parent, "original");
	await assert.rejects(create(path.join(parent, "draft"), "data"));
	assert.equal(await readFile(parent, "utf8"), "original");
});

test("create leaves a dangling symlink and its missing destination alone", {
	skip: process.platform === "win32",
}, async (t) => {
	const dir = await tempDir(t);
	const link = path.join(dir, "link");
	const missing = path.join(dir, "missing");
	await symlink(missing, link);
	assert.deepEqual(await create(link, "data"), exists);
	await assert.rejects(stat(missing), { code: "ENOENT" });
});
