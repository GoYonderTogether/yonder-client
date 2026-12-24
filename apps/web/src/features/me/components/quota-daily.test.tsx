// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { QuotaResponse } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { beforeEach, expect, test, vi } from "vitest";
import { CardsPage, DailyHome, type DailyQuota, DailyRules } from "./quota-daily.tsx";
import { QuotaPause } from "./quota-pause.tsx";
import { exhaustedPools } from "./quota-section.tsx";

const data = vi.hoisted(() => ({
	quota: undefined as QuotaResponse | undefined,
	reset: vi.fn(),
	retry: vi.fn(),
	full: false,
}));
vi.mock("@yonder/ui-data", () => ({
	useInvite: () => ({ data: { cardRewards: { earnedThisMonth: 1, monthlyLimit: 10, capacityReached: data.full } } }),
	useQuota: () => ({ data: data.quota }),
	useResetQuota: (resume?: () => void) => ({
		reset: vi.fn(),
		mutate: (id: string, { onSuccess }: { onSuccess: () => void }) => {
			data.reset(id);
			onSuccess();
			resume?.();
		},
	}),
	useRunActions: () => ({ retry: { mutate: data.retry } }),
}));
function sample(remaining = 0, extra = 0): DailyQuota {
	const d = { granted: 100, remaining, used: 100 - remaining, extraRemaining: extra };
	return {
		pools: { main: { daily: d, remaining: remaining + extra } },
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
	data.reset.mockClear();
	data.retry.mockClear();
	data.full = false;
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
test("quota-only continuation requires confirmation and resumes the exact failed turn once", () => {
	data.quota = sample();
	display(<QuotaPause messageId="result" userMessageId="prompt" runId="failedRun" legacy="legacy" />);
	const open = screen.getByText("使用重置卡并继续");
	fireEvent.click(open);
	fireEvent.click(screen.getByText("取消"));
	expect(data.retry).not.toHaveBeenCalled();
	expect(data.reset).not.toHaveBeenCalled();
	fireEvent.click(open);
	fireEvent.click(screen.getAllByText("使用重置卡并继续").at(-1) as HTMLElement);
	expect(data.reset).toHaveBeenCalledExactlyOnceWith("first");
	expect(data.retry).toHaveBeenCalledExactlyOnceWith({ messageId: "prompt", runId: "failedRun" });
});
test("when another device already restored quota the next step costs no additional card", () => {
	data.quota = sample(100);
	display(<QuotaPause messageId="result" userMessageId="prompt" runId="failedRun" legacy="legacy" />);
	fireEvent.click(screen.getByText("继续任务"));
	expect(data.retry).toHaveBeenCalledOnce();
	expect(data.reset).not.toHaveBeenCalled();
});
