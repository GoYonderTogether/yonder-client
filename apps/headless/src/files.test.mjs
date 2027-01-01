import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, symlink, truncate, writeFile } from "node:fs/promises";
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

test("line-only reads refuse oversize lines and bound the file before allocating", async (t) => {
	const dir = await tempDir(t);
	const file = path.join(dir, "data");
	await writeFile(file, `ok\n${"界".repeat(22000)}`);
	const read = (offset) => runFileOperation({ operation: "read", path: file, args: { offset } });
	const first = await read(1);
	assert.equal(first.result.content, "ok");
	assert.equal(first.result.truncated, true);
	assert.deepEqual(await read(2), { ok: false, error: "line_too_long" });
	await truncate(file, 32 * 1024 * 1024 + 1);
	assert.deepEqual(await read(1), { ok: false, error: "too_large" });
	const grep = await runFileOperation({ operation: "grep", path: dir, args: { query: "ok" } });
	assert.equal(grep.result.truncated, true);
	assert.equal(grep.result.stopReason, "budget");
});

test("read and scan reject non-regular targets and do not follow links", async (t) => {
	const dir = await tempDir(t);
	const unsupported = { ok: false, error: "unsupported_file" };
	assert.deepEqual(await runFileOperation({ operation: "read", path: dir }), unsupported);
	const file = path.join(dir, "sample");
	await writeFile(file, "%PDF-1.5");
	assert.deepEqual(await runFileOperation({ operation: "read", path: file }), {
		ok: false,
		error: "binary_file",
		size: 8,
		fileType: "pdf",
	});
	if (process.platform === "win32") return;
	const alias = path.join(dir, "link");
	await symlink(file, alias);
	for (const operation of ["read", "list", "index", "search", "grep"]) {
		assert.deepEqual(await runFileOperation({ operation, path: alias, args: { query: "sample" } }), unsupported);
	}
});

test("grep distinguishes exhausted results, invalid patterns and cancellation", async (t) => {
	const dir = await tempDir(t);
	const file = path.join(dir, "draft.txt");
	await writeFile(file, "版本甲\n版本乙\n");
	const command = { operation: "grep", path: dir, args: { query: "版本", glob: "**/*.txt", limit: 1 } };
	const page = await runFileOperation(command);
	assert.deepEqual(page.result.matches, [{ path: file, line: 1, text: "版本甲" }]);
	assert.equal(page.result.truncated, true);
	assert.equal(page.result.stopReason, "results");
	assert.deepEqual(await runFileOperation({ ...command, args: { query: "(" } }), {
		ok: false,
		error: "invalid_pattern",
	});
	const controller = new AbortController();
	const pending = runFileOperation(command, controller.signal);
	controller.abort();
	assert.deepEqual(await pending, { ok: false, error: "cancelled" });
});

test("delete requires the last read hash and restore never overwrites a newer draft", async (t) => {
	const dir = await tempDir(t);
	const original = process.env.YONDER_HEADLESS_DATA;
	process.env.YONDER_HEADLESS_DATA = path.join(dir, "data");
	t.after(() => {
		if (original === undefined) delete process.env.YONDER_HEADLESS_DATA;
		else process.env.YONDER_HEADLESS_DATA = original;
	});
	const file = path.join(dir, "draft");
	const draft = await create(file, "original");
	const remove = (expectedHash) => runFileOperation({ operation: "delete", path: file, args: { expectedHash } });
	assert.deepEqual(await remove(undefined), { ok: false, error: "conflict" });
	assert.deepEqual(await remove("0".repeat(64)), { ok: false, error: "conflict" });
	const { result } = await remove(draft.result.hash);
	const restore = () => runFileOperation({ operation: "restore", path: file, args: { recoveryId: result.recoveryId } });
	await create(file, "new draft");
	assert.deepEqual(await restore(), exists);
	assert.equal(await readFile(file, "utf8"), "new draft");
	await rm(file);
	assert.equal((await restore()).result.hash, draft.result.hash);
	assert.equal(await readFile(file, "utf8"), "original");
});

test("V3 grep omits byte-range fields and limits match text to 300 Unicode characters", async (t) => {
	const dir = await tempDir(t);
	const file = path.join(dir, "draft.txt");
	await writeFile(file, "🍃".repeat(301));
	await writeFile(path.join(dir, "binary"), "%PDF-1.5");
	const grep = await runFileOperation({ operation: "grep", path: dir, args: { query: "🍃" } });
	assert.deepEqual(grep.result, {
		kind: "grep",
		path: dir,
		matches: [{ path: file, line: 1, text: "🍃".repeat(300) }],
		truncated: false,
	});
});

test("directory and scan results fit the receipt limit and only scans carry stop reasons", async (t) => {
	const dir = await tempDir(t);
	for (let n = 0; n <= 200; n++) await writeFile(path.join(dir, `file-${n}`), "");
	for (const operation of ["list", "search", "index"]) {
		const result = (await runFileOperation({ operation, path: dir, args: { query: "file", limit: 500 } })).result;
		assert.equal(result.entries.length, 200);
		assert.equal(result.truncated, true);
		assert.equal(result.stopReason, operation === "list" ? undefined : "results");
	}
});

test("receipts preserve a trailing separator without following a directory link", async (t) => {
	const dir = await tempDir(t);
	const root = dir + path.sep;
	const file = path.join(root, "sample");
	await writeFile(file, `${"a\n".repeat(33000)}tail\0`);
	assert.equal((await runFileOperation({ operation: "read", path: file })).error, "binary_file");
	const grep = await runFileOperation({ operation: "grep", path: root, args: { query: "tail" } });
	assert.equal(grep.result.path, root);
	assert.deepEqual(grep.result.matches, []);
	assert.equal((await runFileOperation({ operation: "list", path: root })).result.path, root);
	if (process.platform === "win32") return;
	const link = path.join(dir, "link");
	await symlink(dir, link);
	assert.deepEqual(await runFileOperation({ operation: "list", path: link + path.sep }), {
		ok: false,
		error: "unsupported_file",
	});
});

test("search matches the entry name rather than every file nested in a matching folder", async (t) => {
	const dir = await tempDir(t);
	const folder = path.join(dir, "Topic");
	const file = path.join(folder, "my-topic.md");
	await create(file, "one");
	await create(path.join(folder, "other.md"), "two");
	const { result } = await runFileOperation({ operation: "search", path: dir, args: { query: "topic" } });
	assert.deepEqual(result.entries, [
		{ path: folder, type: "directory" },
		{ path: file, type: "file" },
	]);
});
