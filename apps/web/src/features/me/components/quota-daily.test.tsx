// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { StorageQuota } from "@yonder/api-client";
import type { QuotaResponse } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { CardsPage, DailyHome, type DailyQuota, DailyRules } from "./quota-daily.tsx";
import { QuotaPause } from "./quota-pause.tsx";
import { exhaustedPools, parseQuotaPage, QuotaSection } from "./quota-section.tsx";

const data = vi.hoisted(() => ({
	quota: undefined as QuotaResponse | undefined,
	storage: undefined as StorageQuota | undefined,
	reset: vi.fn(),
	refetch: vi.fn(),
	invites: vi.fn(),
	retry: vi.fn(),
	quote: vi.fn(),
	full: false,
}));
vi.mock("@yonder/ui-data", () => ({
	useUsageRuns: () => ({}),
	useQuotaLedger: () => ({}),
	usePerson: () => ({}),
	useConversations: () => ({}),
	useInvite: () => {
		data.invites();
		if (data.quota?.membership?.wallet)
			return {
				data: {
					pointRewards: {
						points: 20,
						kind: "card",
						earnedThisMonth: 0,
						monthlyLimit: 10,
					},
				},
			};
		return { data: { cardRewards: { earnedThisMonth: 1, monthlyLimit: 10, capacityReached: data.full } } };
	},
	useStorageQuota: () => ({ data: data.storage, refetch: data.refetch }),
	useMe: () => ({ data: { member: { id: "test" } } }),
	useBillingActions: () => ({}),
	usePointsCheckout: () => ({ quote: { mutateAsync: data.quote }, order: {} }),
	useQuota: () => ({ data: data.quota, refetch: data.refetch }),
	useResetQuota: () => ({ mutateAsync: data.reset, reset: vi.fn(), isSuccess: false }),
	useRunActions: () => ({ retry: { mutateAsync: data.retry } }),
}));
function sample(remaining = 0, extra = 0): DailyQuota {
	const d = { granted: 100, remaining, used: 100 - remaining, extraRemaining: extra };
	return {
		pools: { main: { daily: d, remaining: remaining + extra } },
		overflow: { background: { overflow: true, rate: 1, floor: 20 } },
		cycle: { resetsAt: "2099-03-01T20:00:00Z" },
		resetCards: {
			items: [
				{ id: "first", source: "signup", expiresAt: "2099-06-02T02:04:00Z" },
				{ id: "last", source: "weekly", expiresAt: "2099-07-02T02:04:00Z" },
			],
			canUse: remaining < 100,
			usedToday: 0,
			dailyLimit: 2,
			capacity: 10,
		},
	} as DailyQuota;
}
const display = (node: React.ReactNode) => render(<I18nextProvider i18n={createI18n("zh-CN")}>{node}</I18nextProvider>);
beforeEach(() => {
	data.reset.mockReset().mockResolvedValue(sample(100));
	data.retry
		.mockReset()
		.mockResolvedValue({ message: { run: { id: "new", userMessageId: "prompt", status: "queued" } } });
	data.refetch.mockReset().mockImplementation(async () => ({ data: data.quota }));
	data.invites.mockClear();
	data.full = false;
	data.quota = undefined;
	data.storage = undefined;
	Object.defineProperty(window, "matchMedia", {
		configurable: true,
		value: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
	});
});
test("allowance home shows one balance, hides internal pools and keeps history separate", () => {
	const open = vi.fn();
	const quota = sample(64);
	display(<DailyHome quota={quota} open={open} />);
	expect(screen.getByText("64%")).toBeTruthy();
	expect(screen.queryByText(/主额度|后台|模型|表格/)).toBeNull();
	fireEvent.click(screen.getByText("使用记录"));
	expect(open).toHaveBeenCalledWith("history");
	fireEvent.click(screen.getByText("邀请好友"));
	expect(open).toHaveBeenCalledWith("invite");
	expect(exhaustedPools(quota)).toEqual([]);
});
test.each([
	[20, 0, true],
	[19, 2, false],
	[0, 0, false],
] as const)("only labels a positive total at the reserve (%i + %i)", (remaining, extra, reserved) => {
	display(<DailyHome quota={sample(remaining, extra)} open={vi.fn()} />);
	expect(Boolean(screen.queryByText("今日剩余，供你发起对话和任务"))).toBe(reserved);
});
test("remaining reserves keep old accounts working and are expressed as multiples", () => {
	data.full = true;
	const q = sample(0, 10064);
	display(
		<>
			<DailyHome quota={q} open={vi.fn()} />
			<DailyRules quota={q} />
		</>,
	);
	expect(screen.getByText("正在使用额外余额")).toBeTruthy();
	expect(screen.getByText(/04:00 刷新/)).toBeTruthy();
	expect(screen.getByText(/20%.*自动任务暂停.*转到后台/)).toBeTruthy();
	expect(screen.getByText(/100.6 倍/)).toBeTruthy();
	expect(screen.queryByText(/双方各得/)).toBeNull();
	expect(exhaustedPools(q)).toEqual([]);
});
test.each(["full", "empty", "limit"])("prevents spending when %s", (mode) => {
	const q = sample(mode === "full" ? 100 : 0);
	if (mode === "empty") q.resetCards.items = [];
	if (mode === "limit") q.resetCards.usedToday = 2;
	q.resetCards.canUse = false;
	display(<CardsPage quota={q} open={vi.fn()} />);
	expect(screen.queryByRole("button", { name: "使用重置卡" })).toBeNull();
});
function Route() {
	const location = useLocation();
	return <output>{location.pathname}</output>;
}
function pause(q: QuotaResponse | undefined, compact = false) {
	data.quota = q;
	return display(
		<MemoryRouter>
			<QuotaPause messageId="result" userMessageId="prompt" runId="failedRun" compact={compact} legacy="legacy" />
			<Route />
		</MemoryRouter>,
	);
}
function useCardButton() {
	return screen.getByText("使用 1 张并继续");
}

test("one tap submits the exact failed turn once even when tapped twice", async () => {
	pause(sample());
	expect(screen.getByText("重置卡 2 张").closest("[data-interaction-card]")).toBeTruthy();
	expect(data.invites).not.toHaveBeenCalled();
	expect(data.reset).not.toHaveBeenCalled();
	const submit = useCardButton();
	fireEvent.click(submit);
	fireEvent.click(submit);
	expect(await screen.findByText("已使用 1 张重置卡")).toBeTruthy();
	expect(data.reset).toHaveBeenCalledExactlyOnceWith({ cardId: "first", expectedResetsAt: "2099-03-01T20:00:00Z" });
	expect(data.retry).toHaveBeenCalledExactlyOnceWith({ messageId: "prompt", runId: "failedRun" });
	expect(screen.queryByText("继续任务")).toBeNull();
});
test("restored allowance lets an earlier prompt continue without spending a card", async () => {
	pause(sample(100), true);
	fireEvent.click(screen.getByText("继续任务"));
	expect(await screen.findByText("任务已继续")).toBeTruthy();
	expect(data.retry).toHaveBeenCalledOnce();
	expect(data.reset).not.toHaveBeenCalled();
});
test("a balance restored during confirmation quietly offers a free continuation", async () => {
	pause(sample());
	data.refetch.mockImplementationOnce(async () => {
		data.quota = sample(100);
		return { data: data.quota };
	});
	fireEvent.click(useCardButton());
	expect(await screen.findByText("继续任务")).toBeTruthy();
	expect(screen.queryByRole("alert")).toBeNull();
	expect(data.reset).not.toHaveBeenCalled();
	expect(data.retry).not.toHaveBeenCalled();
});
test.each(["expired", "changed", "day", "blocked"])(
	"checks the selected card before charging when %s",
	async (mode) => {
		pause(sample());
		const fresh = sample();
		if (mode === "expired" && fresh.resetCards.items[0]) fresh.resetCards.items[0].expiresAt = "2000-01-01T00:00:00Z";
		if (mode === "changed") fresh.resetCards.items.reverse();
		if (mode === "day") fresh.cycle.resetsAt = "2099-03-02T20:00:00Z";
		if (mode === "blocked") fresh.resetCards.canUse = false;
		data.refetch.mockResolvedValueOnce({ data: fresh });
		fireEvent.click(useCardButton());
		expect(await screen.findByRole("alert")).toBeTruthy();
		expect(data.reset).not.toHaveBeenCalled();
		expect(data.retry).not.toHaveBeenCalled();
	},
);
test("failed reset never resumes", async () => {
	data.reset.mockRejectedValueOnce(new Error());
	pause(sample());
	fireEvent.click(useCardButton());
	expect(await screen.findByText(/未能确认重置结果/)).toBeTruthy();
	expect(data.retry).not.toHaveBeenCalled();
});
test.each(["failed", "cancelled", "other", "network"])("does not claim an unverified retry (%s)", async (mode) => {
	if (mode === "network") data.retry.mockRejectedValueOnce(new Error());
	else
		data.retry.mockResolvedValueOnce({
			message: {
				run: {
					id: "new",
					userMessageId: mode === "other" ? "different" : "prompt",
					status: mode === "other" ? "queued" : mode,
				},
			},
		});
	pause(sample(100));
	fireEvent.click(screen.getByText("继续任务"));
	expect(await screen.findByText(/未能继续/)).toBeTruthy();
	expect(screen.queryByText("任务已继续")).toBeNull();
	expect(screen.getByText("继续任务")).toBeTruthy();
});
test.each(["limit", "empty", "inviteFull"])("offers only valid destinations when %s", (mode) => {
	const q = sample();
	q.resetCards.canUse = false;
	if (mode === "limit") q.resetCards.usedToday = 2;
	else q.resetCards.items = [];
	data.full = mode === "inviteFull";
	pause(q);
	expect(screen.queryByText("使用 1 张并继续")).toBeNull();
	if (mode === "empty") {
		fireEvent.click(screen.getByText("邀请好友得重置卡"));
		expect(screen.getByText("/me/invite")).toBeTruthy();
	} else expect(screen.queryByText("邀请好友得重置卡")).toBeNull();
	fireEvent.click(screen.getByText("查看用量"));
	expect(screen.getByText("/me/quota")).toBeTruthy();
});
test("earlier failed prompts stay compact while exhausted", () => {
	pause(sample(), true);
	expect(screen.getByText("任务已暂停")).toBeTruthy();
	expect(screen.queryByText("使用 1 张并继续")).toBeNull();
});
test("legacy balances keep their original notice", () => {
	const q: QuotaResponse = sample();
	delete q.resetCards;
	pause(q);
	expect(screen.getByText("legacy")).toBeTruthy();
});

function taskReceipt(remaining: number, reserved = false) {
	data.quota = sample(remaining);
	data.quota.cycle.start = "2026-12-28T00:00:00Z";
	return display(
		<MemoryRouter>
			<QuotaPause
				messageId="result"
				notice={{ reserved, tasks: [{ id: "item", title: "库存检查" }], createdAt: "2026-12-28T02:45:00Z" }}
			/>
			<Route />
		</MemoryRouter>,
	);
}

test("a reserve pause explains the balance and opens quota without spending or retrying", () => {
	taskReceipt(18, true);
	expect(screen.getByText("自动任务已暂停")).toBeTruthy();
	expect(screen.getByText("今日额度还剩 18%")).toBeTruthy();
	expect(screen.getByText(/库存检查/)).toBeTruthy();
	expect(screen.queryByText("使用 1 张重置卡")).toBeNull();
	fireEvent.click(screen.getByText("查看用量"));
	expect(screen.getByText("/me/quota")).toBeTruthy();
	expect(data.retry).not.toHaveBeenCalled();
	expect(data.reset).not.toHaveBeenCalled();
});

test("a task receipt can replenish once but cannot replay the task or claim continuation", async () => {
	taskReceipt(0);
	expect(screen.getByText(/任务进度请在原任务中查看/)).toBeTruthy();
	const submit = screen.getByText("使用 1 张重置卡");
	fireEvent.click(submit);
	fireEvent.click(submit);
	expect(await screen.findByText("已使用 1 张重置卡")).toBeTruthy();
	expect(screen.getByText("额度已恢复")).toBeTruthy();
	expect(screen.getByText("库存检查")).toBeTruthy();
	expect(data.reset).toHaveBeenCalledExactlyOnceWith({ cardId: "first", expectedResetsAt: "2099-03-01T20:00:00Z" });
	expect(data.retry).not.toHaveBeenCalled();
	expect(screen.queryByText("任务已继续")).toBeNull();
});

test.each([true, false])("restored balance only shows a historical receipt (reserved %s)", (reserved) => {
	taskReceipt(100, reserved);
	expect(screen.getByText(/库存检查/)).toBeTruthy();
	expect(screen.queryByText("继续任务")).toBeNull();
	expect(screen.queryByText("今日额度已用完")).toBeNull();
	expect(screen.queryByText("自动任务已暂停")).toBeNull();
});

test("an earlier failure after a same-day recharge stays historical when the balance empties again", () => {
	data.quota = { ...sample(0), replenishedAt: "2026-12-28T03:00:00Z" };
	const open = vi.fn();
	display(
		<MemoryRouter>
			<QuotaPause
				messageId="result"
				onOpenTask={open}
				notice={{
					reserved: false,
					tasks: [
						{ id: "item1", title: "库存检查" },
						{ id: "item2", title: "导出表格" },
					],
					createdAt: "2026-12-28T02:00:00Z",
				}}
			/>
		</MemoryRouter>,
	);
	expect(screen.queryByText("使用 1 张重置卡")).toBeNull();
	fireEvent.click(screen.getByText(/导出表格/));
	expect(open).toHaveBeenCalledWith("item2");
});
test("a mixed receipt identifies which task can resume, without promising to replay either", async () => {
	data.quota = sample();
	data.quota.cycle.start = "2026-12-28T00:00:00Z";
	display(
		<MemoryRouter>
			<QuotaPause
				messageId="result"
				notice={{
					reserved: false,
					createdAt: "2026-12-28T01:00:00Z",
					tasks: [
						{ id: "1", title: "产品讨论", stage: "summary", canResume: true },
						{ id: "2", title: "刊登商品", stage: "execution", canResume: false },
					],
				}}
			/>
		</MemoryRouter>,
	);
	expect(screen.getByText(/产品讨论.*生成纪要.*可自动继续/)).toBeTruthy();
	expect(screen.getByText(/刊登商品.*请查看任务进度/)).toBeTruthy();
	fireEvent.click(screen.getByText("使用 1 张重置卡"));
	expect(await screen.findByText("已使用 1 张重置卡")).toBeTruthy();
	expect(screen.getByText(/产品讨论.*可自动继续/)).toBeTruthy();
	expect(data.retry).not.toHaveBeenCalled();
});

test("offer preview switches tiers by keyboard and leaves existing quota controls accessible", () => {
	const open = vi.fn();
	const quota = sample(64);
	quota.membership = {
		plans: [
			{ id: "free", monthlyPoints: 37 },
			{ id: "pro", monthlyPoints: 1234 },
		],
		packs: [{ points: 27 }],
	};
	display(<DailyHome quota={quota} open={open} />);
	expect(screen.queryByText("64%")).toBeNull();
	expect(screen.getByText("1,234 点")).toBeTruthy();
	const pro = screen.getByRole("radio", { name: "Pro" });
	fireEvent.keyDown(pro, { key: "ArrowLeft" });
	expect(screen.getByText("37 点")).toBeTruthy();
	fireEvent.click(pro);
	expect(screen.queryByText("使用记录")).toBeNull();
	fireEvent.click(screen.getByText("卡包"));
	expect(open).toHaveBeenCalledWith("cards");
	fireEvent.click(screen.getByText("用量"));
	expect(screen.getByText("64%")).toBeTruthy();
	fireEvent.click(screen.getByText("使用记录"));
	expect(open).toHaveBeenCalledWith("history");
	expect(screen.queryByText("重置卡")).toBeNull();
	expect(screen.getByText("1,197 点")).toBeTruthy();
	expect(screen.queryByText(/[¥￥$]|倍|单价|月费/)).toBeNull();
	expect(screen.queryByRole("button", { name: "对比方案" })).toBeNull();
	fireEvent.click(screen.getByRole("radio", { name: "免费版" }));
	expect(screen.getByRole("radio", { name: "免费版", checked: true })).toBeTruthy();
	expect(screen.queryByText("1,197 点")).toBeNull();
	expect(data.reset).not.toHaveBeenCalled();
});

test("point packs are read-only and independent of daily quota", () => {
	const quota = sample(0, 12);
	quota.membership = {
		plans: [{ id: "free", monthlyPoints: 37 }],
		packs: [{ points: 27 }],
	};
	display(<DailyHome quota={quota} open={vi.fn()} />);
	fireEvent.click(screen.getByRole("button", { name: "加量" }));
	expect(screen.getByText("27 点")).toBeTruthy();
	expect(screen.queryByText(/[¥￥$]|单价|月费/)).toBeNull();
	expect(screen.getByText(/暂未开放/)).toBeTruthy();
	expect(data.reset).not.toHaveBeenCalled();
});
function pointsAccount(tier: "free" | "plus" | "pro" | "max") {
	const q = sample();
	q.membership = {
		plans: [
			{ id: "free", dailyPoints: 300, monthlyPoints: 0 },
			{ id: "plus", dailyPoints: 330, monthlyPoints: 1000 },
			{ id: "pro", dailyPoints: 400, monthlyPoints: 3000 },
			{ id: "max", dailyPoints: 600, monthlyPoints: 12000 },
		],
		packs: [],
		wallet: {
			tier,
			expiresAt: tier === "pro" ? q.cycle.resetsAt : null,
			membership: 0,
			gift: 0,
			purchased: 0,
			invitePoints: 300,
			daily: { remaining: 0, granted: { free: 300, plus: 330, pro: 400, max: 600 }[tier], resetsAt: q.cycle.resetsAt },
		},
	};
	return q;
}
function plans(quota: DailyQuota, open = vi.fn()) {
	data.quota = quota;
	if (!quota.membership) throw Error();
	quota.membership.checkout = "alipay";
	data.quote.mockReset().mockImplementation(async ({ plan }) => {
		const p = quota.membership?.plans.find((p) => p.id === plan);
		return {
			provider: "alipay",
			currency: "CNY",
			amountMinor: plan === "plus" ? 6900 : plan === "pro" ? 19900 : 64900,
			dailyPoints: p?.dailyPoints,
			points: p?.monthlyPoints,
		};
	});
	display(<QuotaSection page="plans" onOpenPage={open} />);
}
test("free users see Plus first, can compare grants in place and return without ordering", async () => {
	const open = vi.fn();
	plans(pointsAccount("free"), open);
	expect(screen.getByRole("radio", { name: "Plus", checked: true })).toBeTruthy();
	expect(screen.getByText("330 点")).toBeTruthy();
	expect(screen.getByText("1,000 点")).toBeTruthy();
	expect(screen.getByText(/今天最多补发 30 点/)).toBeVisible();
	expect(await screen.findByRole("button", { name: /开通 Plus.*69/ })).toBeEnabled();
	fireEvent.click(screen.getByRole("radio", { name: "Max" }));
	expect(screen.getByText("600 点")).toBeTruthy();
	expect(screen.getByText("12,000 点")).toBeTruthy();
	expect(screen.getByRole("button", { name: /开通 Max.*649/ })).toBeEnabled();
	expect(data.quote).toHaveBeenCalledTimes(3);
	expect(screen.queryByRole("dialog")).toBeNull();
	fireEvent.click(screen.getByRole("radio", { name: "免费版" }));
	expect(screen.getByText("300 点")).toBeVisible();
	expect(screen.queryByText("额外点数")).toBeNull();
	expect(screen.queryByRole("button", { name: /返回|对比方案|开通|升级|付款/ })).toBeNull();
	expect(open).not.toHaveBeenCalled();
});
test.each([
	["plus", "Plus", "69"],
	["pro", "Pro", "199"],
	["max", "Max", "649"],
] as const)("active %s members can renew and cannot buy lower tiers", async (tier, name, amount) => {
	plans(pointsAccount(tier));
	expect(screen.getByRole("radio", { name, checked: true })).toBeTruthy();
	expect(await screen.findByRole("button", { name: new RegExp(`续费 ${name}.*${amount}`) })).toBeEnabled();
	expect(screen.getByRole("radio", { name: "免费版" })).toBeDisabled();
	if (tier !== "plus") expect(screen.getByRole("radio", { name: "Plus" })).toBeDisabled();
	if (tier === "max") expect(screen.getByRole("radio", { name: "Pro" })).toBeDisabled();
	expect(data.quote).toHaveBeenCalledTimes({ plus: 3, pro: 2, max: 1 }[tier]);
});
test("free user without cards sees next reset, referral and top-up in the paused turn", () => {
	const q = pointsAccount("free");
	q.resetCards.items = [];
	pause(q, true);
	expect(screen.getByText("北京时间 04:00 补足")).toBeTruthy();
	expect(screen.getByText("邀请好友得重置卡")).toBeTruthy();
	fireEvent.click(screen.getByText("充值"));
	expect(screen.getByRole("textbox", { name: /自定义金额/ })).toBeTruthy();
	expect(data.reset).not.toHaveBeenCalled();
	expect(data.retry).not.toHaveBeenCalled();
});
test("a member restores only daily points in place without resetting a monthly plan", async () => {
	const q = pointsAccount("pro");
	q.resetCards.items = [{ id: "legacy", source: "weekly", points: 300, expiresAt: "2099-01-01T00:00:00Z" }];
	if (q.pools.main.daily) q.pools.main.daily.granted = 400;
	pause(q);
	expect(screen.getByText(/最多 300 点/)).toBeTruthy();
	expect(screen.getByText(/04:00/)).toBeTruthy();
	fireEvent.click(useCardButton());
	expect(await screen.findByText("已使用 1 张重置卡")).toBeTruthy();
	expect(data.reset).toHaveBeenCalledExactlyOnceWith({ cardId: "legacy", expectedResetsAt: q.cycle.resetsAt });
	expect(data.retry).toHaveBeenCalledOnce();
});

test("paid members are offered cards too when no card is held", () => {
	const q = pointsAccount("pro");
	q.resetCards.items = [];
	pause(q);
	expect(screen.getByText("邀请好友得重置卡")).toBeVisible();
	expect(screen.getByText("北京时间 04:00 补足")).toBeVisible();
});

test.each([
	[390, 300, "预计补回 10 点，余下 290 点不保留。"],
	[399.9999, 20, "预计补回 <0.1 点，余下 20 点不保留。"],
	[0, 300, "预计补回 300 点。"],
] as const)(
	"card confirmation prices only spent daily points (%s remaining, %s card)",
	(remaining, points, expected) => {
		const q = pointsAccount("pro");
		const day = q.membership?.wallet?.daily;
		if (!day) throw new Error("missing daily allowance");
		day.remaining = remaining;
		q.resetCards.items = [{ id: "card", source: "campaign", points, expiresAt: "2099-01-01T00:00:00Z" }];
		display(<CardsPage quota={q} open={vi.fn()} />);
		fireEvent.click(screen.getByText("使用重置卡"));
		expect(screen.getByText(`${expected}实际按用卡时的余额计算。`)).toBeVisible();
		expect(data.reset).not.toHaveBeenCalled();
	},
);

test("a previous Pro subscription keeps its actual allowance until the renewed term", () => {
	const quota = pointsAccount("pro");
	const day = quota.membership?.wallet?.daily;
	if (!day) throw Error("missing daily allowance");
	day.granted = 600;
	plans(quota);
	expect(screen.getByText(/本期每天仍有 600 点/)).toBeVisible();
	expect(screen.getByText(/新日额从下一期生效/)).toBeVisible();
});
test("upgrading shows the grant difference, paused term and one direct action", async () => {
	plans(pointsAccount("pro"));
	fireEvent.click(screen.getByRole("radio", { name: "Max" }));
	expect(screen.getByText(/今天最多补发 200 点。Pro 剩余时间暂停/)).toBeVisible();
	expect(await screen.findByRole("button", { name: /升级至 Max.*649/ })).toBeEnabled();
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(screen.queryByText(/云端存储/)).toBeNull();
});
test("a paused lower subscription displays its return window", () => {
	const q = pointsAccount("pro");
	const wallet = q.membership?.wallet;
	if (!wallet) throw Error();
	wallet.paused = [{ tier: "plus", startsAt: "2099-03-02T00:00Z", expiresAt: "2099-03-12T00:00Z" }];
	plans(q);
	expect(screen.getByText(/Plus 将于.*恢复/)).toBeVisible();
});

test("wallet groups funds and opens top-up in place, with no duplicate summary or payment shortcut", () => {
	const q = pointsAccount("pro");
	const wallet = q.membership?.wallet;
	if (!wallet?.daily) throw Error();
	wallet.daily.remaining = 251;
	wallet.daily.resetsAt = "2099-03-01T21:15:00Z";
	wallet.membership = 2000;
	wallet.purchased = 20;
	wallet.gift = 12;
	wallet.legacy = 4;
	q.pools.main.used = 1_500_000;
	q.resetCards.items = [];
	const open = vi.fn();
	display(<DailyHome quota={q} open={open} />);
	const balance = screen.getByRole("region", { name: "Pro · 可用点数" });
	expect(balance).toHaveTextContent("2,287");
	expect(balance).toHaveTextContent("05:15 补足");
	expect(balance).toHaveTextContent("剩 251 / 400 点");
	const meter = screen.getByRole("meter", { name: "每日赠送剩余点数" });
	expect(meter).toHaveAttribute("value", "251");
	expect(meter).toHaveAttribute("max", "400");
	expect(screen.getByRole("button", { name: /使用记录.*今日已用 150 点/ })).toBeVisible();
	for (const label of ["会员点数", "2,000 点", "赠送点数", "12 点", "原有额度", "4 点"])
		expect(screen.getByText(label)).toBeVisible();
	expect(screen.getByRole("button", { name: /重置卡.*0 张/ })).toBeVisible();
	expect(screen.queryByText(/长期有效|点数明细/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /充值余额.*20 点/ }));
	expect(screen.getByRole("dialog", { name: "充值点数" })).toBeVisible();
	expect(open).not.toHaveBeenCalled();
});
test("wallet switches plans locally and returns to a single daily total", () => {
	const q = pointsAccount("free");
	const daily = q.membership?.wallet?.daily;
	if (!daily) throw Error();
	daily.remaining = 300;
	const open = vi.fn();
	display(<DailyHome quota={q} open={open} />);
	expect(screen.getByText("300")).toBeVisible();
	expect(screen.getByRole("meter")).toHaveAttribute("value", "300");
	expect(screen.getByRole("region").textContent?.match(/300/g)).toHaveLength(1);
	expect(screen.queryByText("今日赠送")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "会员中心" }));
	expect(screen.queryByText("充值余额")).toBeNull();
	expect(screen.getByRole("radio", { name: "Plus", checked: true })).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "我的额度" }));
	expect(screen.getByText("充值余额")).toBeVisible();
	expect(open).not.toHaveBeenCalled();
});
test.each([0, 2300000])("spent daily points only advertise a remaining balance when there is one (%i)", (purchased) => {
	const q = pointsAccount("free");
	const wallet = q.membership?.wallet;
	if (!wallet?.daily) throw Error();
	wallet.daily.resetsAt = "invalid";
	wallet.purchased = purchased;
	q.resetCards.items = [{ id: "expired", source: "campaign", expiresAt: "2000-01-01T00:00:00Z" }];
	display(<DailyHome quota={q} open={vi.fn()} />);
	expect(screen.getByText(purchased ? "已用完" : /今日赠送已用完/)).toBeVisible();
	expect(screen.getByText(/04:00 补足/)).toBeVisible();
	expect(screen.getByRole("meter")).toHaveAttribute("value", "0");
	expect(screen.getByRole("button", { name: /重置卡.*0 张/ })).toBeVisible();

	expect(screen.getByRole("region", { name: "免费版 · 可用点数" })).toHaveTextContent(
		purchased.toLocaleString("zh-CN"),
	);
	expect(screen.queryByText("赠送点数")).toBeNull();
});
test.each([
	{ remaining: 165, used: 1_350_000, cards: 0, purchased: 0, expected: "135" },
	{ remaining: 300, used: 1_350_000, cards: 1, purchased: 0, expected: "135" },
	{ remaining: 0, used: 4_600_500, cards: 0, purchased: 5, expected: "460.1" },
	{ remaining: 300, used: 0, cards: 0, purchased: 0, expected: "0" },
	{ remaining: 299.9999, used: 1, cards: 0, purchased: 0, expected: "<0.1" },
])(
	"usage history reports the full daily main spend ($used units, $cards resets)",
	({ remaining, used, cards, purchased, expected }) => {
		const q = pointsAccount("free");
		const wallet = q.membership?.wallet;
		if (!wallet?.daily) throw Error();
		wallet.daily.remaining = remaining;
		wallet.purchased = purchased;
		q.pools.main.used = used;
		q.resetCards.usedToday = cards;
		display(<DailyHome quota={q} open={vi.fn()} />);
		if (remaining === 165) {
			expect(screen.getByText("每日赠送 300 点 · 04:00 补足")).toBeVisible();
			expect(screen.getByRole("region").textContent?.match(/165/g)).toHaveLength(1);
		}
		const history = screen.getByRole("button", { name: /^使用记录/ });
		expect(history).toHaveTextContent(`今日已用 ${expected} 点`);
		fireEvent.click(history);
		expect(screen.getByRole("dialog", { name: "使用记录" })).toBeVisible();
	},
);
test("English wallet keeps sub-tenth daily points and the full amount used", () => {
	const q = pointsAccount("plus");
	const wallet = q.membership?.wallet;
	if (!wallet?.daily) throw Error();
	wallet.daily.remaining = 0.01;
	wallet.membership = 800;
	wallet.purchased = 1200;
	q.pools.main.used = 3_299_900;
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<DailyHome quota={q} open={vi.fn()} />
		</I18nextProvider>,
	);
	const balance = screen.getByRole("region", { name: "Plus · Available points" });
	expect(balance).toHaveTextContent("<0.1 / 330 pts left");
	expect(balance).toHaveTextContent("Refills at 04:00 Beijing time");
	expect(screen.getByRole("meter", { name: "Daily points left" })).toHaveAttribute("value", "0.01");
	expect(screen.getByRole("button", { name: /Usage history.*330 pts used today/ })).toBeVisible();
});
test("an older wallet has no invented daily grant and preserves reset-card access", () => {
	const q = pointsAccount("plus");
	const wallet = q.membership?.wallet;
	if (!wallet) throw Error();
	delete wallet.daily;
	wallet.membership = 150;
	wallet.expiresAt = "2001-01-03T00:00:00Z";
	display(<DailyHome quota={q} open={vi.fn()} />);
	expect(screen.getByText(/会员已于.*到期/)).toBeVisible();
	expect(screen.getByText("150 点")).toBeVisible();
	expect(screen.queryByRole("meter")).toBeNull();
	expect(screen.queryByText(/补足|每日赠送/)).toBeNull();
	expect(screen.getByRole("button", { name: "使用记录" })).toBeVisible();
	expect(screen.getByRole("button", { name: /重置卡.*2 张/ })).toBeVisible();
});
test("direct top-up opens the amount input with no intermediate purchase dialog", () => {
	data.quota = pointsAccount("free");
	expect(parseQuotaPage("topup")).toEqual({ kind: "topup" });
	display(<QuotaSection page="topup" />);
	expect(screen.getByRole("textbox", { name: /自定义金额/ })).toBeVisible();
	expect(screen.queryByRole("dialog")).toBeNull();
});
test("a direct link respects unavailable checkout", () => {
	const q = pointsAccount("free");
	if (!q.membership) throw Error();
	q.membership.checkout = "disabled";
	data.quota = q;
	display(<QuotaSection page="topup" />);
	expect(screen.queryByRole("textbox")).toBeNull();
	expect(screen.getByText("当前暂不支持购买。")).toBeVisible();
});
test("unavailable checkout keeps balances, cards and usage accessible without purchase buttons", () => {
	const q = pointsAccount("pro");
	if (!q.membership) throw Error();
	q.membership.checkout = "disabled";
	const open = vi.fn();
	display(<DailyHome quota={q} open={open} />);
	expect(screen.getByRole("region", { name: "Pro · 可用点数" })).toBeVisible();
	expect(screen.queryByRole("button", { name: "充值点数" })).toBeNull();
	expect(screen.queryByRole("button", { name: "续费 Pro" })).toBeNull();
	expect(screen.getByRole("button", { name: /^重置卡/ })).toBeVisible();
	fireEvent.click(screen.getByText("使用记录"));
	expect(screen.getByRole("dialog", { name: "使用记录" })).toBeVisible();
});

const limits = { free: 10e9, plus: 50e9, pro: 200e9, max: 1e12 };
function cloud(tier: keyof typeof limits, usedBytes: number, live = true) {
	const q = pointsAccount(tier);
	if (!q.membership) throw new Error();
	q.membership.checkout = live ? "alipay" : "disabled";
	data.quota = q;
	data.storage = {
		limits,
		tier,
		total: { limitBytes: limits[tier], usedBytes },
		attachments: { limitBytes: limits[tier] - 1e9, usedBytes: usedBytes - 1e9 },
		meetings: { usedBytes: 1e9, limitBytes: null },
		maxAttachmentBytes: 50 * 1024 ** 2,
	};
	return q;
}
test("account storage uses the combined limit and links to a plan that fits after a downgrade", () => {
	cloud("free", 55e9);
	const open = vi.fn();
	display(<QuotaSection page="storage" onOpenPage={open} />);
	expect(screen.getByText("已超出当前容量 45 GB")).toBeVisible();
	expect(screen.getByText("54 GB")).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "查看 Pro · 200 GB" }));
	expect(open).toHaveBeenCalledWith("plans-pro");
	fireEvent.click(screen.getByRole("button", { name: "刷新" }));
	expect(data.refetch).toHaveBeenCalledOnce();
});
test("the plan storage benefit opens storage without a duplicate home row", () => {
	const open = vi.fn();
	cloud("plus", 7.5e9);
	display(<QuotaSection onOpenPage={open} />);
	expect(screen.queryByText("云空间")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "会员中心" }));
	fireEvent.click(screen.getByRole("button", { name: /云空间.*50 GB/ }));
	expect(open).toHaveBeenCalledWith("storage");
});
test.each([
	["free", 9.5e9, false, "云空间即将用完，还剩 500 MB"],
	["max", 1e12, true, "云空间已满"],
] as const)("no upgrade prompt for unavailable or highest tier %s", (tier, bytes, live, message) => {
	cloud(tier, bytes, live);
	display(<QuotaSection page="storage" />);
	expect(screen.getByText(message)).toBeVisible();
	expect(screen.queryByRole("button", { name: /查看|充值|重置卡/ })).toBeNull();
});
test("a legacy separate-limit response never advertises combined storage", () => {
	const q = cloud("free", 1e9);
	delete data.storage?.total;
	plans(q);
	expect(screen.queryByText("云空间")).toBeNull();
});
test("each plan shows the matching decimal capacity and the storage route preselects the intended upgrade", () => {
	cloud("free", 100e9);
	if (!data.storage) throw new Error();
	data.storage.limits = { free: 100e9, plus: 500e9, pro: 2e12, max: 10e12 };
	data.storage.retention = { days: 7, temporaryBytes: 0, nextExpiry: null };
	display(<QuotaSection page="plans-pro" />);
	expect(screen.getByRole("radio", { name: "Pro", checked: true })).toBeVisible();
	for (const [name, size] of [
		["免费版", "100 GB"],
		["Plus", "500 GB"],
		["Pro", "2 TB"],
		["Max", "10 TB"],
	] as const) {
		fireEvent.click(screen.getByRole("radio", { name }));
		expect(screen.getByText(size)).toBeVisible();
	}
});

test("over-limit media remains available with its own deadline and no retry instruction", () => {
	cloud("free", 15e9);
	if (!data.storage) throw new Error();
	data.storage.retention = { days: 7, temporaryBytes: 6e9, nextExpiry: "2027-01-05T12:00:00Z" };
	display(<QuotaSection page="storage" />);
	expect(screen.getByText(/临时存储 6 GB.*最早于/)).toBeVisible();
	expect(screen.getByText(/云端保留 7 天/)).toBeVisible();
	expect(screen.queryByText(/回到原处重试|无法上传/)).toBeNull();
});
