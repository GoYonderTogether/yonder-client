import assert from "node:assert/strict";
import test from "node:test";
import { buildInventory } from "./inventory.mjs";

const scannedAt = "2025-01-01T00:00:00.000Z";
const state = {
	selected: ["photos", "ai", "wechat", "qq"],
	sources: [
		{ id: "photos", status: "ready", count: 7 },
		{ id: "ai", status: "partial", count: 4, note: "sensitive" },
		{ id: "wechat", status: "denied", count: 6 },
		{ id: "notes", status: "ready", count: 8 },
		{ id: "qq", status: "unavailable", count: 0 },
	],
	months: [
		{ month: "2025-01", kind: "照片", count: 2 },
		{ month: "2025-01", kind: "截图", count: 3 },
		{ month: "2025-01", kind: "视频", count: 2 },
		{ month: "1985-01", kind: "AI 对话", count: 4, deviceId: "sensitive", text: "sensitive" },
		{ month: "2024-11", kind: "笔记", count: 8 },
		{ month: "2024-11", kind: "微信", count: 6 },
	],
};
test("only selected and available monthly counts leave the device", () => {
	assert.deepEqual(buildInventory(state, scannedAt), {
		scannedAt,
		partial: ["AI 对话"],
		unavailable: ["微信", "QQ"],
		undated: [],
		photoMonths: [],
		calendarMonths: [],
		months: [
			{ month: "1985-01", kind: "ai", count: 4, deviceId: null },
			{ month: "2025-01", kind: "photo", count: 2, deviceId: null },
			{ month: "2025-01", kind: "screenshot", count: 3, deviceId: null },
			{ month: "2025-01", kind: "video", count: 2, deviceId: null },
		],
	});
	assert.deepEqual(buildInventory({ ...state, selected: [] }, scannedAt).months, []);
});
test("inconsistent, duplicate and malformed buckets are rejected", () => {
	const month = state.months[0];
	for (const update of [{ count: 4 }, { month: "2025-00" }, { month: "sensitive" }, { count: 1.5 }]) {
		assert.throws(() =>
			buildInventory({ ...state, months: [{ ...month, ...update }, ...state.months.slice(1)] }, scannedAt),
		);
	}
	assert.throws(() => buildInventory({ ...state, months: [...state.months, month] }, scannedAt));
});
