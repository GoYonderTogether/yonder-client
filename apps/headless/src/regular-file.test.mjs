import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, open, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readRegular } from "./regular-file.mjs";

async function fixture(t) {
	const root = await mkdtemp(path.join(os.tmpdir(), "headless-read-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	return root;
}

test("takes a bounded snapshot and refuses special files and cancelled reads", async (t) => {
	const dir = await fixture(t);
	const file = path.join(dir, "源.txt");
	const data = Buffer.alloc(512 * 1024 + 13, "x");
	await writeFile(file, data);
	assert.deepEqual((await readRegular(file, data.length)).bytes, data);
	assert.equal((await readRegular(file, data.length - 1)).error, "too_large");
	assert.equal((await readRegular(file, data.length, AbortSignal.abort())).error, "cancelled");
	assert.equal((await readRegular(dir, 8)).error, "unsupported_file");
	assert.equal((await readRegular(path.join(dir, "none"), 8)).error, "not_found");
	await writeFile(file, "");
	assert.equal((await readRegular(file, 0)).bytes.length, 0);
	if (process.platform !== "win32") {
		await symlink(file, path.join(dir, "link"));
		assert.equal((await readRegular(path.join(dir, "link"), 8)).error, "unsupported_file");
		const pipe = path.join(dir, "pipe");
		execFileSync("mkfifo", [pipe]);
		assert.equal((await readRegular(pipe, 8)).error, "unsupported_file");
	}
});

test("a file replaced during a read cannot supply a receipt", async (t) => {
	const dir = await fixture(t);
	const file = path.join(dir, "doc");
	await writeFile(file, "first");
	const handle = await open(file, "r");
	const prototype = Object.getPrototypeOf(handle);
	await handle.close();
	const read = prototype.read;
	t.mock.method(
		prototype,
		"read",
		async function (...args) {
			const result = await read.apply(this, args);
			await rename(file, path.join(dir, "old"));
			await writeFile(file, "other");
			return result;
		},
		{ times: 1 },
	);
	assert.deepEqual(await readRegular(file, 8), { ok: false, error: "conflict" });
});
