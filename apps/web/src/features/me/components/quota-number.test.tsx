import type { QuotaResponse } from "@yonder/protocol";
import { expect, test } from "vitest";
import { formatDay, formatExact, formatQuota, formatTokens, remainingPercent } from "./quota-chart.tsx";
import { chargeShare, extraMultiple, share } from "./quota-share.ts";

test("small balances stay exact while large balances use millions", () => {
	expect(formatQuota(41_234_567, "zh-CN")).toBe("41.2M");
	expect(formatQuota(41_234_567, "en")).toBe("41.2M");
	expect(formatQuota(13_000, "en")).toBe("13,000");
	expect(formatQuota(-13_000, "zh-CN", true)).toBe("-13,000");
	expect(formatQuota(20_000_000, "en", true)).toBe("+20M");
	expect(formatQuota(400, "en")).toBe("400");
	expect(formatQuota(0, "en")).toBe("0");
	expect(formatExact(1_200_000, "en")).toBe("1,200,000");
});

test("tokens stay exact, and days are Beijing days", () => {
	expect(formatTokens(8_000, "en")).toBe("8,000");
	expect(formatTokens(1_250_000, "en")).toBe("1,250,000");
	expect(formatDay("2026-11-19", "en")).toBe("11/19");
	expect(formatDay("2026-11-19", "zh-CN")).toBe("11/19");
});
test("empty grants cannot imply full availability", () => {
	expect(remainingPercent({ granted: 0, remaining: 0 })).toBe(0);
	expect(remainingPercent({ granted: 0, remaining: 1 })).toBe(0);
	expect(remainingPercent({ granted: 10, remaining: 0 })).toBe(0);
	expect(remainingPercent({ granted: 10, remaining: 4 })).toBe(40);
});

test("pool shares preserve tiny charges and reject missing, mixed or historical denominators", () => {
	expect(share(1, 1e8, "en", 4)).toBe("<0.0001%");
	expect(share(99999, 100000, "en")).toBe(">99%");
	expect(share(5, 0, "en")).toBe("—");
	const quota = {
		cycle: { start: "2026-12-01T00:00:00Z", resetsAt: "2026-12-02T00:00:00Z" },
		pools: { main: { granted: 50000, daily: { granted: 10000 } } },
	} as QuotaResponse;
	const call = { pool: "main" as const, at: quota.cycle.start, cost: 5, usageKnown: true, overflowRate: null };
	expect(chargeShare(quota, call, "en")).toBe("<1%");
	expect(chargeShare(quota, { ...call, at: quota.cycle.resetsAt }, "en")).toBe("—");
	expect(chargeShare(quota, { ...call, overflowRate: 1 }, "en")).toBe("—");
	expect(chargeShare(quota, { ...call, at: "2026-11-01T00:00:00Z" }, "en")).toBe("—");
});

test("whole shares preserve both endpoints and bonus ratios use at most one decimal", () => {
	expect(share(0, 1000, "en")).toBe("0%");
	expect(share(1, 1000, "en")).toBe("<1%");
	expect(share(1000, 1000, "en")).toBe("100%");
	expect(extraMultiple(65000000, 645161, "zh-CN")).toBe("100.8");
	expect(extraMultiple(20000, 10000, "en")).toBe("2");
	expect(extraMultiple(1, 10000, "en")).toBe("<0.1");
	expect(extraMultiple(1, 0, "en")).toBe("—");
});
