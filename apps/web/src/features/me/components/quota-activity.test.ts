import type { QuotaResponse, UsageRun } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { expect, test } from "vitest";
import { activities, activityName, chargedIncomplete, subtotal } from "./quota-activity.ts";

const run: UsageRun = {
	id: "aud_1",
	at: "2026-11-19T15:59:00Z",
	purpose: "other",
	pool: "background",
	conversationId: null,
	title: null,
	models: [],
	scene: null,
	calls: 1,
	cost: 5,
	inputTokens: 0,
	outputTokens: 0,
	cacheWriteTokens: 0,
	cacheReadTokens: 0,
	usageKnown: true,
	ok: true,
	overflowRate: null,
};
test("old nullable purposes and blank technical titles still name the activity", () => {
	const { t } = createI18n("zh-CN");
	for (const title of [null, "  \u200b", "run_abc", "未命名任务", "undefined"]) {
		expect(
			activityName(
				{ ...run, title, purpose: null as unknown as UsageRun["purpose"], scene: "chat", pool: "main" },
				undefined,
				undefined,
				t,
			),
		).toBe("和 Bot 聊天");
	}
	expect(activityName({ ...run, pool: "tools" }, undefined, undefined, t)).toBe("使用工具");
});
test("only detached background rows coalesce across pages by Beijing day", () => {
	const task = { ...run, id: "run_a", title: "整理日程", cost: 0 };
	const rows = activities([
		run,
		{ ...run, id: "aud_2", cost: 0 },
		{ ...run, id: "aud_3", cost: 0, ok: false },
		run,
		{ ...run, id: "aud_4", at: "2026-11-19T16:00:00Z" },
		task,
		{ ...task, id: "run_b" },
		{ ...run, id: "qle_5", pool: "tools" },
	]);
	expect(rows.map((r) => r.run.id)).toEqual(["aud_1", "aud_4", "run_a", "run_b", "qle_5"]);
	expect(rows[0]?.batch?.map((r) => r.id)).toEqual(["aud_1"]);
});
test("only verified same-pool current charges use the daily grant", () => {
	const quota = {
		cycle: { start: "2026-11-18T20:00:00Z", resetsAt: "2026-11-19T20:00:00Z" },
		pools: { background: { granted: 500, daily: { granted: 100 } } },
	} as QuotaResponse;
	expect(subtotal(quota, [run, run], "zh-CN")).toBe("10%");
	for (const change of [
		{ at: quota.cycle.resetsAt },
		{ pool: "main" as const },
		{ overflowRate: 2 },
		{ usageKnown: false, cost: 0 },
	]) {
		expect(subtotal(quota, [run, { ...run, ...change }], "zh-CN")).toBe("—");
	}
});
test("daily mode shifts the grouping day to 04:00 Beijing without dropping incomplete charged work", () => {
	const rows = [
		run,
		{ ...run, id: "aud_6", ok: false, at: "2026-11-19T19:59:59Z" },
		{ ...run, id: "aud_7", at: "2026-11-19T20:00:00Z" },
	];
	expect(activities(rows, true).map((r) => r.batch?.length)).toEqual([2, 1]);
	expect(activities(rows, false).map((r) => r.batch?.length)).toEqual([1, 2]);
});

test("only charged final failures are shown, never intermediate failures or free cancellations", () => {
	expect(chargedIncomplete({ ...run, calls: 3, ok: true })).toBe(false);
	expect(chargedIncomplete({ ...run, ok: false, cost: 0 })).toBe(false);
	expect(chargedIncomplete({ ...run, ok: false, cost: 5 })).toBe(true);
});
