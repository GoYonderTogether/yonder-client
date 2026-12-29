// @vitest-environment jsdom
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { paymentAction, useCheckoutMode } from "../../../lib/payment-providers.ts";
import { PointPayment } from "./quota-payment.tsx";
import { usePlanPrices } from "./quota-payment-form.tsx";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const actions = vi.hoisted(() => ({
	read: vi.fn(),
	refreshQuota: vi.fn(),
	create: vi.fn(),
	quote: vi.fn(),
	reset: vi.fn(),
}));
const offer = { points: 120, dailyPoints: 12, provider: "alipay", currency: "CNY", amountMinor: 1250 };
const receipt = {
	...offer,
	id: "ord_test",
	status: "pending",
	expiresAt: "2099-01-01T00:00:00Z",
	action: { type: "redirect", url: "https://openapi.alipay.com/gateway.do?fixture=1" },
};
vi.mock("@yonder/ui-data", () => ({
	useBillingActions: () => actions,
	usePointsCheckout: () => ({
		quote: { mutateAsync: actions.quote, reset: actions.reset },
		order: { mutateAsync: actions.create, reset: actions.reset },
	}),
}));
beforeEach(() => {
	localStorage.clear();
	vi.resetAllMocks();
	vi.useFakeTimers();
	actions.quote.mockResolvedValue(offer);
	actions.create.mockResolvedValue(receipt);
	actions.read.mockResolvedValue(receipt);
	vi.spyOn(window, "open").mockReturnValue(null);
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
	vi.restoreAllMocks();
});
function page(key = "payment-user", plan: "pro" | "topup" = "pro", onDone = vi.fn()) {
	return render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<PointPayment storageKey={key} plan={plan === "topup" ? undefined : plan} reminder={false} onDone={onDone} />
		</I18nextProvider>,
	);
}
async function tick(ms = 0) {
	await act(() => vi.advanceTimersByTimeAsync(ms));
}
async function click(name: RegExp) {
	await tick();
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name }));
	});
}
test("payment only opens trusted cashier on user action and waits for matching fulfilled payment", async () => {
	const popup = vi.mocked(window.open);
	page();
	await click(/支付宝付款.*12.50/);
	expect(actions.create).toHaveBeenCalledWith({ plan: "pro", amountMinor: 1250, requestKey: expect.any(String) });
	expect(localStorage.getItem("payment-user")).not.toContain("gateway.do");
	expect(popup).toHaveBeenCalledOnce();
	expect(popup).toHaveBeenCalledWith(receipt.action.url, "_blank", "noopener,noreferrer");
	actions.read.mockResolvedValue({ ...receipt, status: "paid", fulfilled: false });
	await act(async () => {
		fireEvent.focus(window);
	});
	expect(actions.refreshQuota).not.toHaveBeenCalled();
	expect(screen.queryByRole("button", { name: /重新打开支付宝/ })).toBeNull();
	actions.read.mockResolvedValue({ ...receipt, status: "paid", fulfilled: true });
	await act(() => vi.advanceTimersByTimeAsync(5000));
	expect(actions.refreshQuota).toHaveBeenCalledOnce();
	expect(screen.getByText("点数已到账")).toBeVisible();
	expect(localStorage.getItem("payment-user")).toBeNull();
	await act(() => vi.advanceTimersByTimeAsync(5000));
	expect(actions.refreshQuota).toHaveBeenCalledOnce();
});
test("recover the original order after losing the network response, never under another account", async () => {
	actions.create.mockRejectedValueOnce(new Error("offline"));
	const first = page();
	await click(/支付宝付款/);
	first.unmount();
	const other = page("other-user");
	expect(screen.queryByText("继续原订单")).toBeNull();
	other.unmount();
	page();
	await click(/继续原订单/);
	expect(actions.create.mock.calls[0]).toEqual(actions.create.mock.calls[1]);
	expect(actions.read).toHaveBeenCalledWith(receipt.id, expect.any(AbortSignal));
});
test("a mismatched amount or untrusted payment action never opens a payment URL", async () => {
	const popup = vi.mocked(window.open);
	actions.create
		.mockResolvedValueOnce({ ...receipt, amountMinor: 900 })
		.mockResolvedValueOnce({ ...receipt, action: { type: "redirect", url: "https://example.org/pay" } });
	page();
	await click(/支付宝付款/);
	await click(/继续原订单/);
	expect(screen.queryByText("重新打开支付宝")).toBeNull();
	expect(popup).not.toHaveBeenCalled();
	expect(actions.read).not.toHaveBeenCalled();
});
test("reopening a paid order checks its status before any further purchase", async () => {
	const initial = page();
	await click(/支付宝付款/);
	initial.unmount();
	actions.read.mockResolvedValueOnce({ ...receipt, status: "paid", fulfilled: true });
	await act(async () => {
		page();
	});
	expect(actions.create).toHaveBeenCalledOnce();
	expect(actions.refreshQuota).toHaveBeenCalledOnce();
	expect(screen.getByText("点数已到账")).toBeVisible();
});

function defer<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { resolve, promise };
}
const oneYuan = { points: 20, amountMinor: 100, provider: "alipay", currency: "CNY" };
function inputAmount(value: string) {
	fireEvent.change(screen.getByRole("textbox"), { target: { value } });
}
test("a top-up shows the quoted points, opens the cashier once and returns automatically after credit", async () => {
	const done = vi.fn();
	actions.quote.mockResolvedValue(oneYuan);
	actions.create.mockResolvedValue({ ...receipt, ...oneYuan, dailyPoints: undefined });
	page("payment-user", "topup", done);
	inputAmount("1");
	await tick(250);
	expect(actions.quote).toHaveBeenCalledWith({ yuan: 1 });
	expect(screen.getByText("20 点")).toBeVisible();
	expect(screen.getByText("充值点数长期有效，不改变当前会员方案。")).toBeVisible();
	expect(actions.create).not.toHaveBeenCalled();
	await click(/支付宝付款.*1/);
	expect(actions.create).toHaveBeenCalledWith({ yuan: 1, amountMinor: 100, requestKey: expect.any(String) });
	expect(window.open).toHaveBeenCalledOnce();
	expect(screen.queryByRole("textbox")).toBeNull();
	expect(screen.getByText("等待付款")).toBeVisible();
	actions.read.mockResolvedValue({ ...receipt, status: "paid", fulfilled: false });
	await tick(3000);
	expect(screen.getByText("付款成功，正在到账")).toBeVisible();
	expect(screen.queryByRole("button")).toBeNull();
	actions.read.mockResolvedValue({ ...receipt, status: "paid", fulfilled: true });
	await tick(5000);
	expect(screen.getByText(/20 点 · ¥1/)).toBeVisible();
	expect(actions.refreshQuota).toHaveBeenCalledOnce();
	expect(done).not.toHaveBeenCalled();
	expect(screen.queryByRole("button")).toBeNull();
	await tick(1200);
	expect(done).toHaveBeenCalledOnce();
});

test("larger top-ups show the current quoted price, including the maximum custom amount", async () => {
	actions.quote.mockImplementation(async ({ yuan }) => ({ ...oneYuan, points: yuan * 20, amountMinor: yuan * 100 }));
	page("large-topup", "topup");
	await click(/^¥500$/);
	await tick(250);
	expect(actions.quote).toHaveBeenCalledWith({ yuan: 500 });
	expect(screen.getByRole("button", { name: /支付宝付款.*500/ })).toBeEnabled();
	inputAmount("9999");
	await tick(250);
	expect(actions.quote).toHaveBeenCalledWith({ yuan: 9999 });
	expect(screen.getByRole("button", { name: /支付宝付款.*9,999/ })).toBeEnabled();
	expect(actions.create).not.toHaveBeenCalled();
});
test("only the last valid whole amount is quotable; stale replies cannot change the offer", async () => {
	const deferred = defer<typeof oneYuan>();
	actions.quote
		.mockReturnValueOnce(deferred.promise)
		.mockResolvedValue({ ...oneYuan, amountMinor: 5000, points: 1000 });
	page("payment-user", "topup");
	for (const v of ["00", "0", "1.1", "-1", "10000", "0.5"]) inputAmount(v);
	await tick(300);
	expect(actions.quote).not.toHaveBeenCalled();
	inputAmount("1");
	await tick(250);
	inputAmount("5");
	inputAmount("50");
	await tick(250);
	expect(actions.quote).toHaveBeenCalledTimes(2);
	await act(async () => {
		deferred.resolve(oneYuan);
	});
	expect(screen.queryByText("20 点")).toBeNull();
	expect(screen.getByRole("button", { name: /支付宝付款.*50/ })).toBeEnabled();
	inputAmount("60");
	expect(screen.queryByText(/支付宝付款/)).toBeNull();
	await tick(250);
	expect(screen.getByRole("alert")).toBeVisible();
	expect(actions.create).not.toHaveBeenCalled();
});

test("blocked checkout reopens the same signed action and never creates a second order", async () => {
	vi.mocked(window.open).mockImplementationOnce(() => {
		throw new Error("blocked");
	});
	page();
	await click(/支付宝付款/);
	expect(screen.getByText("无法打开支付宝收银台。")).toBeVisible();
	await click(/重新打开支付宝/);
	expect(actions.create).toHaveBeenCalledOnce();
	expect(window.open).toHaveBeenCalledTimes(2);
	expect(screen.getByText("等待付款")).toBeVisible();
	expect(vi.mocked(window.open).mock.calls[0]).toEqual(vi.mocked(window.open).mock.calls[1]);
});

test("mobile checkout keeps the original page and pending order if browser storage rejects writes", async () => {
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
	vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
		throw new Error("Storage full");
	});
	const url = new URL("https://openapi.alipay.com/gateway.do?method=alipay.trade.wap.pay&sign=fixture");
	url.searchParams.set("return_url", `${window.location.origin}/v1/billing/return/alipay`);
	actions.create.mockResolvedValueOnce({ ...receipt, action: { type: "redirect", url: url.href } });
	const first = page("memory-only");
	await click(/支付宝付款/);
	expect(window.open).toHaveBeenCalledWith(url.href, "_blank", "noopener,noreferrer");
	first.unmount();
	actions.read.mockResolvedValueOnce({ ...receipt, status: "paid", fulfilled: true });
	page("memory-only");
	await tick();
	expect(screen.getByText("点数已到账")).toBeVisible();
	expect(actions.create).toHaveBeenCalledOnce();
});

test("a changed account cannot launch another account's delayed checkout", async () => {
	const delayed = defer<typeof receipt>();
	actions.create.mockReturnValueOnce(delayed.promise);
	const old = page();
	await click(/支付宝付款/);
	old.unmount();
	page("second");
	await act(async () => {
		delayed.resolve(receipt);
	});
	expect(window.open).not.toHaveBeenCalled();
	expect(localStorage.getItem("second")).toBeNull();
	expect(localStorage.getItem("payment-user")).not.toContain("gateway.do");
});

test("a quote failure can be retried without creating an order", async () => {
	actions.quote.mockRejectedValueOnce(new Error("offline"));
	page();
	await tick();
	expect(screen.getByRole("alert")).toBeVisible();
	await click(/重新查询状态/);
	await tick();
	expect(screen.getByRole("button", { name: /支付宝付款/ })).toBeEnabled();
	expect(actions.create).not.toHaveBeenCalled();
});

test("failed receipt polling retries only the original order and expired orders cannot reopen", async () => {
	actions.read.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ ...receipt, status: "expired" });
	page();
	await click(/支付宝付款/);
	expect(screen.getByText("无法查询支付状态。")).toBeVisible();
	await click(/重新查询状态/);
	expect(screen.getByText("订单已过期。")).toBeVisible();
	expect(actions.create).toHaveBeenCalledOnce();
	expect(window.open).toHaveBeenCalledOnce();
	expect(localStorage.getItem("payment-user")).toBeNull();
	expect(actions.refreshQuota).not.toHaveBeenCalled();
});
test("resuming from a reminder never places or opens an order automatically", async () => {
	const initial = page();
	await click(/支付宝付款/);
	initial.unmount();
	const resume = vi.fn();
	await act(async () => {
		render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<PointPayment storageKey="payment-user" plan={undefined} reminder onResume={resume} />
			</I18nextProvider>,
		);
	});
	await click(/查看订单/);
	expect(resume).toHaveBeenCalledOnce();
	expect(actions.create).toHaveBeenCalledOnce();
	expect(window.open).toHaveBeenCalledOnce();
});

const wechatOrder = {
	...receipt,
	provider: "wechat",
	action: { type: "qr", url: "weixin://wxpay/bizpayurl?pr=fixture" },
};

test("desktop only opens a WeChat QR after selection and waits for fulfillment", async () => {
	actions.quote.mockResolvedValue({ ...offer, providers: ["alipay", "wechat"] });
	actions.create.mockResolvedValue(wechatOrder);
	page();
	await tick();
	expect(screen.getByRole("button", { name: /支付宝付款/ })).toBeEnabled();
	expect(actions.create).not.toHaveBeenCalled();
	await click(/微信支付.*12.50/);
	expect(actions.create).toHaveBeenCalledExactlyOnceWith({
		plan: "pro",
		provider: "wechat",
		amountMinor: 1250,
		requestKey: expect.any(String),
	});
	expect(window.open).not.toHaveBeenCalled();
	expect(screen.getByRole("img", { name: "用微信扫码支付" })).toBeVisible();
	expect(localStorage.getItem("payment-user")).not.toContain("weixin:");
	actions.read.mockResolvedValue({ ...receipt, status: "paid", fulfilled: false });
	await tick(3000);
	expect(screen.queryByRole("img", { name: "用微信扫码支付" })).toBeNull();
	expect(actions.refreshQuota).not.toHaveBeenCalled();
	actions.read.mockResolvedValue({ ...receipt, status: "paid", fulfilled: true });
	await tick(5000);
	expect(actions.refreshQuota).toHaveBeenCalledOnce();
});

test("restoring a WeChat payment reuses the original key and never redirects to Alipay", async () => {
	actions.quote.mockResolvedValue({ ...offer, provider: "wechat", providers: ["wechat"] });
	actions.create.mockResolvedValue(wechatOrder);
	const initial = page();
	await click(/微信支付/);
	initial.unmount();
	page();
	await tick();
	expect(actions.create).toHaveBeenCalledOnce();
	await click(/继续原订单/);
	expect(actions.create).toHaveBeenCalledTimes(2);
	expect(actions.create.mock.calls[1]).toEqual(actions.create.mock.calls[0]);
	expect(window.open).not.toHaveBeenCalled();
});

test.each([receipt, { ...wechatOrder, action: { type: "qr", url: "https://example.org/" } }])(
	"rejects mismatched or foreign WeChat actions",
	async (invalid) => {
		actions.quote.mockResolvedValue({ ...offer, provider: "wechat", providers: ["wechat"] });
		actions.create.mockResolvedValue(invalid);
		page();
		await click(/微信支付/);
		expect(screen.queryByRole("img", { name: "用微信扫码支付" })).toBeNull();
		expect(window.open).not.toHaveBeenCalled();
		expect(actions.read).not.toHaveBeenCalled();
	},
);

test("mobile browser quotes never offer desktop WeChat QR", async () => {
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Android");
	actions.quote.mockResolvedValue({ ...offer, providers: ["alipay", "wechat"] });
	page();
	await tick();
	expect(screen.queryByRole("button", { name: /微信支付/ })).toBeNull();
	expect(screen.getByRole("button", { name: /支付宝付款/ })).toBeEnabled();
});

const appId = "wx1234567890abcdef";
const appParams = {
	appId,
	partnerId: "1234567890",
	prepayId: "example",
	packageValue: "Sign=WXPay",
	timeStamp: "1800000000",
	sign: "fixture",
	nonceStr: "test",
} as const;
const appOrder = { ...wechatOrder, provider: "wechat", action: { type: "wechat-app", ...appParams } } as const;

test.each(["Android", "iPhone"])("WeChat app checkout on %s requires both opt-ins", async (agent) => {
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent);
	invoke.mockResolvedValue(appId);

	const { result, rerender } = renderHook(
		(enabled: boolean) =>
			useCheckoutMode({
				checkout: "disabled",
				providers: ["wechat"],
				plans: [],
				packs: [],
				...(enabled ? { wechatApp: true } : {}),
			}),
		{ initialProps: false },
	);
	expect(result.current).toBe("disabled");
	expect(invoke).not.toHaveBeenCalled();
	await act(async () => {
		rerender(true);
	});
	await tick();
	if (agent === "Android") {
		expect(invoke).toHaveBeenCalledExactlyOnceWith("plugin:yonder-wechat|pay_app_id");
		expect(result.current).toEqual({ appId });
	} else {
		expect(result.current).toBe("disabled");
		expect(invoke).not.toHaveBeenCalled();
	}
});

test("Android app handoff never marks a purchase paid or stores signed launch parameters", async () => {
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Android");
	actions.quote.mockResolvedValue({ ...offer, providers: ["wechat", "alipay"], wechatApp: true });
	actions.create.mockResolvedValue(appOrder);
	invoke.mockRejectedValueOnce(new Error("cancelled"));
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<PointPayment storageKey="app-order" plan="pro" appId={appId} />
		</I18nextProvider>,
	);
	await click(/微信支付/);
	expect(actions.create).toHaveBeenCalledWith(expect.objectContaining({ provider: "wechat", wechatApp: true }));
	expect(invoke).toHaveBeenCalledExactlyOnceWith("plugin:yonder-wechat|pay", appParams);
	expect(screen.getByText("无法打开微信支付。")).toBeVisible();
	expect(screen.queryByRole("img")).toBeNull();
	expect(localStorage.getItem("app-order")).not.toContain("prepayId");
	expect(actions.refreshQuota).not.toHaveBeenCalled();
	await click(/继续原订单/);
	expect(actions.create).toHaveBeenCalledOnce();
	expect(invoke).toHaveBeenCalledTimes(2);
	expect(actions.refreshQuota).not.toHaveBeenCalled();
	actions.read.mockResolvedValue({ ...receipt, status: "paid", fulfilled: true });
	await tick(3000);
	expect(actions.refreshQuota).toHaveBeenCalledOnce();
	expect(localStorage.getItem("app-order")).toBeNull();
	expect(paymentAction({ provider: "wechat", wechatApp: true }, appOrder, "wx0000000000000000")).toBeUndefined();
	expect(paymentAction({ provider: "wechat" }, appOrder, appId)).toBeUndefined();
});

test("an older Android shell without a payment bridge offers no real checkout even if the server allows it", async () => {
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Android");
	invoke.mockRejectedValueOnce(new Error("missing"));
	const { result } = renderHook(() =>
		useCheckoutMode({ plans: [], packs: [], providers: ["wechat", "alipay"], wechatApp: true, checkout: "alipay" }),
	);
	await tick();
	expect(result.current).toBe("disabled");
	expect(invoke).toHaveBeenCalledExactlyOnceWith("plugin:yonder-wechat|pay_app_id");
});

test("the default amount is quoted without ordering, and a failed payment rechecks the same amount before retry", async () => {
	const ten = { ...oneYuan, points: 200, amountMinor: 1000 };
	actions.quote.mockResolvedValue(ten);
	actions.create.mockResolvedValue({ ...receipt, ...ten, dailyPoints: undefined });
	actions.read.mockResolvedValue({ ...receipt, status: "failed" });
	page("test-topup", "topup");
	await tick(250);
	expect(actions.quote).toHaveBeenCalledExactlyOnceWith({ yuan: 10 });
	expect(actions.create).not.toHaveBeenCalled();
	await click(/支付宝付款.*10/);
	expect(screen.getByText("支付失败。")).toBeVisible();
	await click(/重新付款/);
	await tick(250);
	expect(actions.quote).toHaveBeenCalledTimes(2);
	expect(actions.create).toHaveBeenCalledOnce();
	expect(screen.getByRole("button", { name: /支付宝付款.*10/ })).toBeEnabled();
});

test("membership shows a verified amount and opens the cashier directly without a second quote", async () => {
	const done = vi.fn();
	const { result } = renderHook(() =>
		usePlanPrices(
			[
				{ id: "plus", monthlyPoints: 50, dailyPoints: 5 },
				{ id: "pro", monthlyPoints: 120, dailyPoints: 12 },
				{ id: "max", monthlyPoints: 300, dailyPoints: 30 },
			],
			"live",
			"pro",
		),
	);
	await tick();
	expect(actions.quote).toHaveBeenCalledTimes(2);
	expect(actions.quote).not.toHaveBeenCalledWith({ plan: "plus" });
	expect(result.current.failed.max).toBe(true);
	expect(result.current.offers.max).toBeUndefined();
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<PointPayment
				storageKey="for-plan"
				plan="pro"
				planAction="续费 Pro"
				planOffer={result.current.offers.pro}
				onDone={done}
			/>
		</I18nextProvider>,
	);
	await click(/续费 Pro.*12.50/);
	expect(actions.quote).toHaveBeenCalledTimes(2);
	expect(actions.create).toHaveBeenCalledExactlyOnceWith({
		plan: "pro",
		amountMinor: 1250,
		requestKey: expect.any(String),
	});
	expect(window.open).toHaveBeenCalledOnce();
	actions.read.mockResolvedValue({ ...receipt, status: "paid", fulfilled: true });
	await tick(3000);
	expect(actions.refreshQuota).toHaveBeenCalledOnce();
	await tick(1200);
	expect(done).toHaveBeenCalledOnce();
});
