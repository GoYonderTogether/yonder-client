// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import type { QuotaResponse } from "@yonder/protocol";
import { createMemoryStorage } from "@yonder/ui-data";
import { createI18n, type Locale } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useChatBalanceHint } from "./use-chat-balance.ts";

const storage = createMemoryStorage();
let foreground = true;
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useData: () => ({ storage }),
}));
vi.mock("../../../lib/foreground.ts", async (original) => ({
	...(await original<typeof import("../../../lib/foreground.ts")>()),
	isForeground: () => foreground,
}));

const start = "2026-12-30T16:00:00Z";
const resetsAt = "2026-12-31T16:00:00Z";
function balance(used: number, daily: number, extra = 2_000) {
	return {
		cycle: { start, resetsAt },
		pools: { main: { used: Math.round(used * 10_000), daily: { granted: 3_300_000 } } },
		membership: {
			wallet: {
				tier: "plus",
				expiresAt: null,
				gift: 0,
				membership: extra,
				purchased: 0,
				invitePoints: 0,
				daily: { granted: 330, remaining: daily, resetsAt },
			},
		},
	} as QuotaResponse;
}

function watch(initial?: QuotaResponse, locale: Locale = "zh-CN") {
	const i18n = createI18n(locale);
	const initialProps: { owner: string | undefined; quota: QuotaResponse | undefined } = { owner: "me", quota: initial };
	const { result, rerender, unmount } = renderHook(({ owner, quota }) => useChatBalanceHint(owner, quota), {
		initialProps,
		wrapper: ({ children }) => <I18nextProvider i18n={i18n}>{children}</I18nextProvider>,
	});
	return {
		result,
		update: (quota?: QuotaResponse, owner: string | undefined = "me") => rerender({ owner, quota }),
		leave: () => rerender({ owner: undefined, quota: undefined }),
		unmount,
	};
}

const tick = (ms: number) =>
	act(() => {
		vi.advanceTimersByTime(ms);
	});

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date("2026-12-31T08:00:00Z"));
	storage.clear();
	foreground = true;
});
afterEach(() => vi.useRealTimers());

test.each([
	["en", 12_000.1, "12,000.1 pts available"],
	["zh-CN", 0.001, "可用 <0.1 点"],
	["zh-CN", 123_456_789, "可用 1.23亿 点"],
	["en", 123_456_789, "123M pts available"],
] as const)("a charge of exactly 5%% shows the localized %s total for %s", (locale, remaining, text) => {
	const { result, update } = watch(balance(330, 0, remaining + 16.5), locale);
	update(balance(346.5, 0, remaining));
	tick(1_200);
	expect(result.current).toBe(text);
});

test("the initial balance is silent, small charges accumulate and a burst shows only the settled total", () => {
	const { result, update } = watch();
	update(balance(130, 200));
	tick(5_000);
	expect(result.current).toBeUndefined();
	update(balance(146.4, 183.6));
	tick(2_000);
	expect(result.current).toBeUndefined();
	update(balance(146.5, 183.5));
	tick(1_000);
	update(balance(150, 180));
	tick(1_199);
	expect(result.current).toBeUndefined();
	tick(1);
	expect(result.current).toBe("可用 2,180 点");
	tick(2_000);
	expect(result.current).toBe("可用 2,180 点");
	tick(450);
	expect(result.current).toBeUndefined();
});

test("extra points count after the daily allowance runs out, with one cooldown across remounts and no replay", () => {
	const first = watch(balance(330, 0));
	first.update(balance(350, 0, 1_980));
	tick(1_200);
	expect(first.result.current).toBe("可用 1,980 点");
	first.unmount();
	const { result, update } = watch(balance(350, 0, 1_980));
	update(balance(380, 0, 1_950));
	tick(1_200);
	expect(result.current).toBeUndefined();
	tick(600_000);
	expect(result.current).toBeUndefined();
	update(balance(381, 0, 1_949));
	tick(1_200);
	expect(result.current).toBeUndefined();
	update(balance(400, 0, 1_930));
	tick(1_200);
	expect(result.current).toBe("可用 1,930 点");
});

test("expiry, refunds and replenishments are not charges, even when a small charge coincides with expiry", () => {
	const { result, update } = watch(balance(130, 200));
	for (const q of [
		balance(130, 200, 1_000),
		balance(131, 199, 0),
		balance(161, 199, 0),
		balance(160, 200, 0),
		{ ...balance(200, 160, 0), replenishedAt: "2026-12-31T07:55:00Z" },
	]) {
		update(q);
		tick(1_200);
		expect(result.current).toBeUndefined();
	}
});

test("a new account, cycle, reset or missing data cannot inherit a pending charge", () => {
	const { result, update } = watch(balance(130, 200));
	update(balance(150, 180));
	update(balance(170, 160), "other");
	tick(1_200);
	expect(result.current).toBeUndefined();
	update({ ...balance(190, 140), cycle: { start: "2026-12-31T07:59:00Z", resetsAt } }, "other");
	tick(1_200);
	expect(result.current).toBeUndefined();
	update(balance(210, 120));
	update({ ...balance(230, 100), resetCards: { usedToday: 1 } } as QuotaResponse);
	tick(1_200);
	expect(result.current).toBeUndefined();
	update();
	update(balance(270, 60));
	tick(1_200);
	expect(result.current).toBeUndefined();
	update(balance(290, 40));
	tick(1_200);
	expect(result.current).toBe("可用 2,040 点");
	update(balance(310, 20), "other");
	expect(result.current).toBeUndefined();
	update(balance(330, 0), "other");
	tick(1_200);
	expect(result.current).toBe("可用 2,000 点");
});

test("an incomplete wallet or a daily reset during the quiet interval cancels the hint", () => {
	const { result, update } = watch(balance(130, 200));
	update(balance(150, 180));
	const incomplete = balance(170, 160);
	const wallet = incomplete.membership?.wallet;
	if (wallet) wallet.membership = Number.NaN;
	update(incomplete);
	tick(1_200);
	expect(result.current).toBeUndefined();
	update(balance(190, 140));
	vi.setSystemTime(Date.parse(resetsAt) - 500);
	update(balance(210, 120));
	tick(1_200);
	expect(result.current).toBeUndefined();
});

test("leaving the chat, opening settings or losing foreground cancels pending and visible hints", () => {
	const { result, update, leave } = watch(balance(130, 200));
	update(balance(150, 180));
	leave();
	update(balance(170, 160));
	tick(1_200);
	expect(result.current).toBeUndefined();
	update(balance(190, 140));
	foreground = false;
	tick(1_200);
	expect(result.current).toBeUndefined();
	foreground = true;
	tick(60_000);
	expect(result.current).toBeUndefined();
	update(balance(210, 120));
	tick(1_200);
	expect(result.current).toBe("可用 2,120 点");
	leave();
	expect(result.current).toBeUndefined();
	update(balance(210, 120));
	expect(result.current).toBeUndefined();
});
