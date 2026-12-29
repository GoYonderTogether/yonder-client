// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { QuotaPool, UsageOverview } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";

const pool = (granted: number, remaining: number) => ({
	granted,
	used: granted - remaining,
	remaining,
	remainingPercent: (remaining / granted) * 100,
});
const quota = {
	balance: 41_200_000,
	granted: 65_000_000,
	used: 23_800_000,
	pools: {
		main: pool(65_000_000, 41_200_000),
		background: pool(5_000_000, 2_100_000),
		coding: pool(5_000_000, 400_000),
		external: pool(2_000_000, 800_000),
		tools: pool(10_000_000, 9_000_000),
	},
	overflow: {
		main: { overflow: false, rate: 1, floor: null },
		background: { overflow: true, rate: 1, floor: 13_000_000 },
		coding: { overflow: true, rate: 1.2, floor: 13_000_000 },
		external: { overflow: false, rate: 1, floor: null },
		tools: { overflow: false, rate: 1, floor: null },
	},
	configVersion: 1,
	cycle: { start: "2026-11-01T00:00:00+08:00", resetsAt: "2026-12-01T00:00:00+08:00" },
};
const zero: Record<QuotaPool, number> = { main: 0, background: 0, coding: 0, external: 0, tools: 0 };
const overview: UsageOverview = {
	range: { kind: "cycle", start: "2026-11-01", end: "2026-11-19" },
	totals: {
		calls: 12,
		cost: 3_000_000,
		inputTokens: 1,
		outputTokens: 1,
		cacheWriteTokens: 0,
		cacheReadTokens: 0,
		unknownUsageCalls: 0,
	},
	daily: [
		{ date: "2026-11-18", cost: { ...zero, main: 1_000_000, background: 500_000 }, calls: 5 },
		{ date: "2026-11-19", cost: { ...zero, main: 1_500_000 }, calls: 7 },
	],
	byPool: {
		main: { cost: 2_500_000, calls: 10 },
		background: { cost: 500_000, calls: 2 },
		coding: { cost: 0, calls: 0 },
		external: { cost: 0, calls: 0 },
		tools: { cost: 0, calls: 0 },
	},
	byPurpose: [
		{ purpose: "chat", cost: 2_000_000, calls: 9, runs: 6 },
		{ purpose: "scheduled", cost: 1_000_000, calls: 3, runs: 2 },
	],
	topConversations: [],
};
const overflowRun = {
	id: "run_1",
	title: "整理商品",
	pool: "coding",
	calls: 1,
	cost: 20,
	at: "2026-11-18T04:00:00Z",
	ok: true,
	overflowRate: 1.2,
	overflow: true,
};
vi.mock("@yonder/ui-data", () => ({
	useQuota: () => ({ data: quota }),
	useQuotaConfig: () => ({ data: { monthly: { main: 20_000_000 } } }),
	useUsageOverview: () => ({ data: overview }),
	useUsageRuns: () => ({ data: { pages: [{ items: [overflowRun] }] } }),
	useQuotaLedger: () => ({
		data: {
			pages: [
				{
					items: [
						{
							id: "entry",
							kind: "grant_signup",
							pool: "main",
							amount: 987654,
							note: "internal-rate",
							at: overflowRun.at,
						},
					],
				},
			],
		},
	}),
	useUsageRunCalls: () => ({ data: { items: [overflowRun], hasMore: false } }),
	useConversations: () => ({ data: { items: [] } }),
	usePerson: () => undefined,
}));

import { poolRule } from "./quota-chart.tsx";
import { QuotaLedger, QuotaRunList } from "./quota-details.tsx";
import { parseQuotaPage, QuotaSection } from "./quota-section.tsx";

function show(locale: "zh-CN" | "en", onOpenPage = vi.fn()) {
	render(
		<I18nextProvider i18n={createI18n(locale)}>
			<QuotaSection onOpenPage={onOpenPage} />
		</I18nextProvider>,
	);
	return onOpenPage;
}

test("the first screen shows available balances and usage without pricing or the retired external pool", () => {
	show("zh-CN");
	const main = screen.getByRole("button", { name: "查看主额度详情" });
	expect(main).toHaveTextContent("63%");
	expect(main).toHaveTextContent("已用 37%");
	expect(screen.getByRole("button", { name: "查看执行详情" })).toHaveTextContent("8%");
	expect(screen.queryByRole("button", { name: "查看对外详情" })).toBeNull();
	expect(screen.queryByText(/额度 = ¥/)).toBeNull();
	expect(screen.queryByText("输入 Token")).toBeNull();
	expect(screen.getByRole("button", { name: /和 Bot 聊天/ })).toHaveTextContent("67%");
	expect(main).toHaveTextContent("2026年12月1日 00:00（北京时间）");
	// No per-call list on the first screen; it lives behind 「全部记录」.
	expect(screen.queryByText("模型调用")).toBeNull();
});

test("every figure opens the page behind it", () => {
	const open = show("en");
	fireEvent.click(screen.getByRole("button", { name: "Open Background details" }));
	fireEvent.click(screen.getByRole("button", { name: "11/18, usage 40%" }));
	fireEvent.click(screen.getByRole("button", { name: /Scheduled tasks/ }));
	fireEvent.click(screen.getByRole("button", { name: "All usage" }));
	expect(open.mock.calls.map(([page]) => page)).toEqual([
		"pool-background",
		"day-2026-11-18-main-cycle",
		"purpose-scheduled",
		"runs",
	]);
});

test("the chart has a table view with every number, so colour is never the only key", () => {
	show("en");
	fireEvent.click(screen.getByRole("button", { name: "Table" }));
	const table = screen.getByRole("table");
	const rows = within(table).getAllByRole("row");
	expect(rows[1]).toHaveTextContent("60%");
	expect(rows[2]).toHaveTextContent("40%");
	expect(rows[2]).not.toHaveTextContent("0.5M");
});

test("daily grants show the daily share separately from bonuses", () => {
	const old = quota.pools.main;
	const cycle = quota.cycle;
	try {
		Object.assign(quota.pools, {
			main: { ...old, daily: { granted: 10000, used: 5000, remaining: 5000, extraRemaining: 2000 } },
		});
		quota.cycle = { start: "2026-11-19T00:00:00+08:00", resetsAt: "2026-11-20T01:15:00+08:00" };
		show("zh-CN");
		const main = screen.getByRole("button", { name: "查看主额度详情" });
		expect(main).toHaveTextContent("今日主额度剩余50%");
		expect(main).toHaveTextContent("已用 50%");
		expect(main).toHaveTextContent("每天 01:15 恢复（北京时间）");
		expect(main).toHaveTextContent("每日额度的 0.2 倍");
	} finally {
		quota.pools.main = old;
		quota.cycle = cycle;
	}
});

test("unclassified usage stays visible without offering an invalid filter", () => {
	const saved = overview.byPurpose;
	try {
		overview.byPurpose = [null, "future"].map((purpose) => ({
			purpose,
			cost: 10,
			calls: 2,
			runs: 2,
		})) as UsageOverview["byPurpose"];
		show("zh-CN");
		expect(screen.getByText("其他使用")).toBeVisible();
		expect(screen.getByText("<1%")).toBeVisible();
		expect(screen.queryByRole("button", { name: /其他使用/ })).toBeNull();
	} finally {
		overview.byPurpose = saved;
	}
});

test("a single day opens its records directly; a table switch never points to a blank chart", () => {
	const saved = overview.daily;
	try {
		overview.daily = [{ date: "2026-11-19", cost: { ...zero, main: quota.pools.main.used }, calls: 2 }];
		const open = show("en");
		expect(screen.queryByRole("button", { name: "Table" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "11/19, usage 37%" }));
		expect(open.mock.calls[0]?.[0]).toBe("day-2026-11-19-main-cycle");
	} finally {
		overview.daily = saved;
	}
});

test("day links retain the source pool and range without breaking older unfiltered links", () => {
	expect(parseQuotaPage("day-2026-11-19")).toEqual({ kind: "day", date: "2026-11-19" });
	expect(parseQuotaPage("day-2026-11-19-coding-7d")).toEqual({
		kind: "day",
		date: "2026-11-19",
		pool: "coding",
		range: "7d",
	});
	expect(parseQuotaPage("day-2026-11-19-bogus-7d")).toBeNull();
});

test("seven-day shares use only that pool’s cost even when most calls cost very little", () => {
	const saved = overview.daily;
	const range = overview.range;
	try {
		overview.range = { ...range, kind: "7d" };
		overview.daily = [
			{ date: "2026-11-18", cost: { ...zero, main: 1, coding: 3000 }, calls: 499 },
			{ date: "2026-11-19", cost: { ...zero, main: 99 }, calls: 1 },
		];
		show("zh-CN");
		expect(screen.getByText("各日占近 7 天用量")).toBeVisible();
		expect(screen.getByRole("button", { name: "11/18，用量 1%" })).toBeVisible();
		expect(screen.getByRole("button", { name: "11/19，用量 99%" })).toBeVisible();
		expect(screen.queryByText(/次调用/)).toBeNull();
	} finally {
		overview.daily = saved;
		overview.range = range;
	}
});
test("calls with no cost never become usage", () => {
	const saved = overview.daily;
	try {
		overview.daily = [{ date: "2026-11-18", cost: zero, calls: 499 }];
		show("zh-CN");
		expect(screen.getByText("这段时间还没有用量")).toBeVisible();
	} finally {
		overview.daily = saved;
	}
});

test("overflow explains the charge without publishing the multiplier", () => {
	const i18n = createI18n("zh-CN");
	expect(poolRule("coding", quota, i18n.t, "zh-CN")).toBe("用完扣主额度 · 主额度至少保留 20%");
	render(
		<I18nextProvider i18n={i18n}>
			<QuotaRunList filter={{}} />
		</I18nextProvider>,
	);
	fireEvent.click(screen.getByRole("button", { name: /整理商品/ }));
	expect(screen.getByText("用完扣主额度")).toBeVisible();
	expect(screen.queryByText(/1\.2|倍/)).toBeNull();
});

test.each([
	["zh-CN", "注册赠送 · 主额度"],
	["en", "Sign-up grant · Main"],
] as const)("ledger omits raw units in %s", (locale, label) => {
	const { container } = render(
		<I18nextProvider i18n={createI18n(locale)}>
			<QuotaLedger />
		</I18nextProvider>,
	);
	expect(screen.getByText(label)).toBeVisible();
	expect(container.querySelector("time")).toHaveAttribute("datetime", overflowRun.at);
	expect(container.textContent).not.toMatch(/987,?654|internal-rate/);
});

test("point routes keep the balance and plan information separate", () => {
	expect(parseQuotaPage("plans")).toEqual({ kind: "plans" });
	expect(parseQuotaPage("details")).toEqual({ kind: "details" });
	expect(parseQuotaPage("storage")).toEqual({ kind: "storage" });
});
