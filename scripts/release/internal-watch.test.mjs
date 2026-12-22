import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { tick } from "./internal-watch.mjs";

test("only clean changes advance latest, preserve previous and serialize channels", (t) => {
	const base = mkdtempSync(join(tmpdir(), "yonder-watch-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const url = "https://lab.example.org";
	let commit = null;
	let runs = 0;
	const options = {
		base,
		snapshot: () => commit,
		build: () => {
			runs++;
			assert.equal(tick("mini", url, options), "busy");
			return mkdtempSync(join(base, "internal-"));
		},
	};
	const run = () => tick("web", url, options);
	assert.equal(run(), "waiting for clean main");
	assert.equal(runs, 0);
	commit = "a".repeat(40);
	const file = run();
	const read = () => JSON.parse(readFileSync(file, "utf8"));
	const first = read();
	assert.equal(first.previous, null);
	assert.equal(run(), "unchanged");
	assert.equal(runs, 1);
	commit = "b".repeat(40);
	assert.equal(run(), file);
	const second = read();
	assert.deepEqual(second.previous, first.latest);
	assert.notEqual(second.latest.folder, first.latest.folder);
	commit = "c".repeat(40);
	assert.throws(
		() =>
			tick("web", url, {
				...options,
				build() {
					throw new Error("broken");
				},
			}),
		/broken/,
	);
	assert.deepEqual(read(), second);
	assert.throws(
		() =>
			tick("web", url, {
				...options,
				build() {
					commit = null;
					return "dirty";
				},
			}),
		/Source changed/,
	);
	assert.deepEqual(read(), second);
	commit = "d".repeat(40);
	assert.notEqual(tick("web", "https://other.example.org", options), file);
	assert.deepEqual(read(), second);
	assert.throws(() => tick("web", "https://yonderbot.net", options));
	assert.throws(() => tick("../stable", url, options));
});
