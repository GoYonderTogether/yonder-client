import { describe, expect, test } from "vitest";
import { describePlan, formatInstant, orderPlans, planSortTime, planStatusKey, zonedParts } from "./schedule-format.ts";

/** The plan's own zone decides every displayed hour; the browser's zone is never consulted. */
const t = (key: string): string => {
	const table: Record<string, string> = {
		"tasks.kindDaily": "每天",
		"tasks.kindWeekly": "每周",
		"tasks.weekday1": "周一",
		"tasks.weekday3": "周三",
	};
	return table[key] ?? key;
};

describe("schedule formatting", () => {
	test("a wall-clock time is read in the plan's zone, not the process's", () => {
		const instant = new Date("2026-11-17T01:00:00.000Z");
		expect(zonedParts("Asia/Shanghai", instant)).toEqual({ year: 2026, month: 11, day: 17, hour: 9, minute: 0 });
		expect(zonedParts("UTC", instant)).toEqual({ year: 2026, month: 11, day: 17, hour: 1, minute: 0 });
	});

	test("a recurring plan reads as its own schedule, without the browser's hour", () => {
		expect(describePlan({ kind: "daily", at: "09:00", weekdays: [], timezone: "Asia/Shanghai" }, t)).toBe("每天 09:00");
		expect(describePlan({ kind: "weekly", at: "09:00", weekdays: [3, 1], timezone: "Asia/Shanghai" }, t)).toBe(
			"每周 周一、周三 09:00",
		);
	});

	test("a one-off plan shows its instant in its own zone", () => {
		expect(
			describePlan({ kind: "once", at: "2026-11-17T01:00:00.000Z", weekdays: [], timezone: "Asia/Shanghai" }, t),
		).toBe("2026-11-17 09:00");
	});

	test("an absolute instant is shown in the plan's zone", () => {
		// The exact wording is locale data; the hour is what must not move.
		expect(formatInstant("Asia/Shanghai", "2026-11-17T01:00:00.000Z", "en-US")).toContain("9:00");
		expect(formatInstant("UTC", "2026-11-17T01:00:00.000Z", "en-US")).toContain("1:00");
	});
});

describe("the one status word a plan's row shows", () => {
	test("a running plan adds nothing; a stopped one says why", () => {
		expect(planStatusKey("active")).toBeNull();
		expect(planStatusKey("paused")).toBe("tasks.goalState.paused");
		expect(planStatusKey("ended")).toBe("tasks.planEnded");
		expect(planStatusKey("missed")).toBe("tasks.resultMissed");
	});
});

describe("shared plan filtering and sorting", () => {
	const now = new Date("2026-12-21T06:00:00.000Z");

	test("only active plans with valid nextRunAt produce a finite sort time", () => {
		expect(planSortTime({ status: "active", nextRunAt: "2026-12-21T08:00:00.000Z" })).toBe(
			Date.parse("2026-12-21T08:00:00.000Z"),
		);
		expect(planSortTime({ status: "active", nextRunAt: null })).toBe(Infinity);
		expect(planSortTime({ status: "active", nextRunAt: "not-a-date" })).toBe(Infinity);
		expect(planSortTime({ status: "paused", nextRunAt: "2026-12-21T08:00:00.000Z" })).toBe(Infinity);
		expect(planSortTime({ status: "missed", nextRunAt: "2026-12-21T08:00:00.000Z" })).toBe(Infinity);
	});

	test("list mode keeps paused and missed plans while timeline mode keeps only future active plans", () => {
		const plans = [
			{ id: "active-later", status: "active" as const, archived: false, nextRunAt: "2026-12-21T10:00:00.000Z" },
			{ id: "paused", status: "paused" as const, archived: false, nextRunAt: "2026-12-21T07:00:00.000Z" },
			{ id: "missed", status: "missed" as const, archived: false, nextRunAt: "2026-12-21T07:30:00.000Z" },
			{ id: "ended", status: "ended" as const, archived: false, nextRunAt: "2026-12-21T07:15:00.000Z" },
			{ id: "archived", status: "active" as const, archived: true, nextRunAt: "2026-12-21T07:05:00.000Z" },
			{ id: "active-at-now", status: "active" as const, archived: false, nextRunAt: now.toISOString() },
			{ id: "active-past", status: "active" as const, archived: false, nextRunAt: "2026-12-21T05:00:00.000Z" },
			{ id: "active-missing", status: "active" as const, archived: false, nextRunAt: null },
			{ id: "active-invalid", status: "active" as const, archived: false, nextRunAt: "not-a-date" },
			{ id: "active-sooner", status: "active" as const, archived: false, nextRunAt: "2026-12-21T08:00:00.000Z" },
		];

		expect(orderPlans(plans, { mode: "list" }).map(({ plan }) => plan.id)).toEqual([
			"active-past",
			"active-at-now",
			"active-sooner",
			"active-later",
			"paused",
			"missed",
			"active-missing",
			"active-invalid",
		]);
		expect(orderPlans(plans, { mode: "timeline", now })).toEqual([
			{ plan: plans[9], nextRunMs: Date.parse("2026-12-21T08:00:00.000Z") },
			{ plan: plans[0], nextRunMs: Date.parse("2026-12-21T10:00:00.000Z") },
		]);
	});
});
