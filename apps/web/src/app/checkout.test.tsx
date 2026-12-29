// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { CheckoutEntry } from "./checkout.tsx";

const actions = vi.hoisted(() => ({ create: vi.fn(), read: vi.fn(), refreshQuota: vi.fn() }));
vi.mock("@yonder/ui-data", () => ({
	useBillingCatalog: () => [
		{ id: "fixture", title: "Credit pack", amountMinor: 1234, currency: "CNY", providers: ["wechat", "alipay"] },
	],
	useBillingActions: () => actions,
}));
vi.mock("./commerce-dialog.tsx", () => ({
	CommerceDialog: ({ children }: { children: ReactNode }) => children,
}));

test("checkout follows the server after expiry and refreshes credits only once paid", async () => {
	vi.useFakeTimers();
	try {
		const status = { id: "fixture-order", status: "pending", expiresAt: new Date(Date.now() + 1000).toISOString() };
		actions.create.mockResolvedValue({ ...status, action: { type: "qr", url: "weixin://wxpay/bizpayurl?pr=fixture" } });
		actions.read.mockResolvedValue(status);
		render(
			<I18nextProvider i18n={createI18n("en")}>
				<CheckoutEntry />
			</I18nextProvider>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Buy credits" }));
		expect(actions.create).not.toHaveBeenCalled();
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "WeChat Pay" }));
		});
		expect(actions.create).toHaveBeenCalledWith("fixture", "wechat", expect.any(AbortSignal));
		expect(screen.getByRole("img", { name: "Scan with WeChat to pay" })).toBeVisible();

		await act(() => vi.advanceTimersByTimeAsync(2000));
		expect(screen.getByText("Checking for a final payment result…")).toBeVisible();
		expect(screen.queryByRole("img")).not.toBeInTheDocument();
		expect(actions.refreshQuota).not.toHaveBeenCalled();

		actions.read.mockResolvedValue({ ...status, status: "paid" });
		await act(() => vi.advanceTimersByTimeAsync(5000));
		expect(screen.getByText("Payment confirmed.")).toBeVisible();
		expect(actions.refreshQuota).toHaveBeenCalledOnce();
	} finally {
		vi.useRealTimers();
	}
});

test("Alipay selection and checkout show the brand without changing button names", async () => {
	const order = { id: "fixture-order", status: "pending", expiresAt: new Date(Date.now() + 60000).toISOString() };
	actions.create.mockResolvedValue({
		...order,
		action: { type: "redirect", url: "https://openapi.alipay.com/gateway.do?sign=fixture" },
	});
	actions.read.mockResolvedValue(order);
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<CheckoutEntry />
		</I18nextProvider>,
	);
	fireEvent.click(screen.getByRole("button", { name: "Buy credits" }));
	const select = screen.getByRole("button", { name: "Alipay" });
	const logo = select.querySelector("img");
	expect(logo).toHaveAttribute("alt", "");
	expect(logo).toHaveAttribute("aria-hidden", "true");
	expect(screen.getByRole("button", { name: "WeChat Pay" }).querySelector("img")?.src).not.toBe(logo?.src);
	await act(async () => fireEvent.click(select));
	expect(actions.create).toHaveBeenCalledWith("fixture", "alipay", expect.any(AbortSignal));
	expect(screen.getByRole("button", { name: "Open Alipay checkout" }).querySelector("img")?.src).toBe(logo?.src);
});
