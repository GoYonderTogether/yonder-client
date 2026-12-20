import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { photoMetadata, selectPreviews } from "./photos.mjs";

test("metadata keeps local minute and optional favorite without raw PhotoKit fields", () => {
	const item = { favorite: false, resources: [{ name: "example" }], id: "opaque asset", coordinate: null };
	assert.deepEqual(photoMetadata(new Date(2025, 10, 3, 0, 0, 0), item), { minute: 0, favorite: false });
	assert.deepEqual(photoMetadata(new Date(2025, 10, 3, 23, 59, 59), {}), { minute: 1439 });
	const utc = new Date("2026-01-03T17:00:00.000Z");
	assert.equal(photoMetadata(utc, {}).minute, utc.getHours() * 60 + utc.getMinutes());
});

test("local inventory anonymizes an approximately four kilometer grid and skips unusable positions", () => {
	const date = new Date(2026, 4, 6, 13, 45);
	const sample = (coordinate) => photoMetadata(date, { coordinate, favorite: true });
	const a = sample([21.003, 1.005, 100]);
	assert.deepEqual(Object.keys(a).sort(), ["area", "favorite", "minute"]);
	assert.match(a.area, /^[a-f0-9]{16}$/);
	assert.equal(a.area, sample([21.0031, 1.0051, 25]).area);
	assert.notEqual(a.area, sample([21.05, 1.005, 25]).area);
	for (const loc of [
		[91, 1, 0],
		[0, 181, 1],
		[1, 1, -1],
		[25, 25, 4500],
		[1, 1, null],
		[null, 0, 1],
		[0, Number.NaN, 1],
		[],
		undefined,
	]) {
		assert.deepEqual(sample(loc), { minute: 825, favorite: true });
	}
});

test("a preview request rejects unsafe scopes without starting the connector", async () => {
	const id = "0".repeat(64);
	for (const [date, ids] of [
		["2026-02-29", [id]],
		["2026-01-01", [id, id]],
		["2026-01-01", ["x"]],
		["2026-01-01", [id, "1".repeat(64), "2".repeat(64), "3".repeat(64)]],
		["2026-01-01", []],
	]) {
		assert.deepEqual(await selectPreviews(date, ids, () => assert.fail("unexpected read")), []);
	}
});
test("local previews are requested by day, never include screenshots, video or a reordered neighbor", async () => {
	const key = (id) => createHash("sha256").update(`photos:${id}`).digest("hex");
	const date = "2026-12-31";
	const row = { type: "image", date: `${date}T12:00:00Z`, mediaSubtypes: 0, jpeg: "/9j/2Q==" };
	const matching = { ...row, id: "a" };
	const inventory = [
		{ ...row, id: "b", mediaSubtypes: 4 },
		{ ...row, id: "c", type: "video" },
		matching,
		{ ...row, id: "d" },
	];
	const calls = [];
	const got = await selectPreviews(date, ["a", "b", "c"].map(key), async (op, from, to, size) => {
		calls.push([op, from, to, size]);
		return op === "inventory" ? inventory : [inventory[3], matching, inventory[0]];
	});
	assert.deepEqual(got, [{ id: key("a"), jpeg: row.jpeg }]);
	assert.deepEqual(calls, [
		["inventory", date, "2027-01-01", 200],
		["thumbs", date, "2027-01-01", 3],
	]);
	assert.deepEqual(
		await selectPreviews(date, [key("a")], async (op) =>
			op === "inventory" ? inventory : [{ ...matching, jpeg: "missing" }],
		),
		[],
	);
	assert.deepEqual(
		await selectPreviews(date, [key("b")], async (op) => {
			assert.equal(op, "inventory");
			return inventory;
		}),
		[],
	);
});
