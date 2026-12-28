// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PointPayment } from "./quota-payment.tsx";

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
		quote: { data: offer, mutate: actions.quote, reset: actions.reset },
		order: { mutateAsync: actions.create, reset: actions.reset },
	}),
}));
beforeEach(() => {
	localStorage.clear();
	vi.resetAllMocks();
	vi.useFakeTimers();
	actions.create.mockResolvedValue(receipt);
	actions.read.mockResolvedValue(receipt);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});
function page(key = "payment-user") {
	return render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<PointPayment storageKey={key} plan="pro" reminder={false} />
		</I18nextProvider>,
	);
}
async function click(name: RegExp) {
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name }));
	});
}
test("payment only opens trusted cashier on user action and waits for matching fulfilled payment", async () => {
	const popup = vi.spyOn(window, "open").mockReturnValue(null);
	page();
	await click(/确认订单.*12.50/);
	expect(actions.create).toHaveBeenCalledWith({ plan: "pro", amountMinor: 1250, requestKey: expect.any(String) });
	expect(localStorage.getItem("payment-user")).not.toContain("gateway.do");
	expect(popup).not.toHaveBeenCalled();
	await click(/打开支付宝收银台/);
	expect(popup).toHaveBeenCalledWith(receipt.action.url, "_blank", "noopener,noreferrer");
	actions.read.mockResolvedValue({ ...receipt, status: "paid", fulfilled: false });
	await act(async () => {
		fireEvent.focus(window);
	});
	expect(actions.refreshQuota).not.toHaveBeenCalled();
	expect(screen.queryByRole("button", { name: /打开支付宝/ })).toBeNull();
	actions.read.mockResolvedValue({ ...receipt, status: "paid", fulfilled: true });
	await act(() => vi.advanceTimersByTimeAsync(5000));
	expect(actions.refreshQuota).toHaveBeenCalledOnce();
	expect(screen.getByText("点数已到账。")).toBeVisible();
	expect(localStorage.getItem("payment-user")).toBeNull();
	await act(() => vi.advanceTimersByTimeAsync(5000));
	expect(actions.refreshQuota).toHaveBeenCalledOnce();
});
test("recover the original order after losing the network response, never under another account", async () => {
	actions.create.mockRejectedValueOnce(new Error("offline"));
	const first = page();
	await click(/确认订单/);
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
	actions.create
		.mockResolvedValueOnce({ ...receipt, amountMinor: 900 })
		.mockResolvedValueOnce({ ...receipt, action: { type: "redirect", url: "https://example.org/pay" } });
	page();
	await click(/确认订单/);
	await click(/继续原订单/);
	expect(screen.queryByText("打开支付宝收银台")).toBeNull();
	expect(actions.read).not.toHaveBeenCalled();
});
test("reopening a paid order checks its status before any further purchase", async () => {
	const initial = page();
	await click(/确认订单/);
	initial.unmount();
	actions.read.mockResolvedValueOnce({ ...receipt, status: "paid", fulfilled: true });
	await act(async () => {
		page();
	});
	expect(actions.create).toHaveBeenCalledOnce();
	expect(actions.refreshQuota).toHaveBeenCalledOnce();
	expect(screen.getByText("点数已到账。")).toBeVisible();
});
