// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { ApiError } from "@yonder/api-client";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { BalanceSummary, PointsCheckout, PointsWallet } from "./quota-wallet.tsx";

const checkout = vi.hoisted(() => ({
	quote: { mutate: vi.fn(), reset: vi.fn(), data: undefined as undefined | { points: number } },
	order: {
		mutate: vi.fn(),
		reset: vi.fn(),
		isError: false,
		error: null as null | ApiError,
		data: undefined as undefined | { points: number; expiresAt: string },
	},
}));
vi.mock("@yonder/ui-data", () => ({
	usePointsCheckout: () => checkout,
	useStorageQuota: () => ({
		data: {
			attachments: { usedBytes: 1048576, limitBytes: 2097152 },
			meetings: { usedBytes: 3145728, limitBytes: null },
		},
	}),
}));
const display = (child: React.ReactNode) => <I18nextProvider i18n={createI18n("zh-CN")}>{child}</I18nextProvider>;
test("custom amount requires a whole number, ignores stale quotes and retries the same pending order", () => {
	const { rerender } = render(display(<PointsCheckout />));
	const input = screen.getByRole("textbox");
	for (const value of ["0", "0.5", "-1", "1e3", "10000", "10 "]) {
		fireEvent.change(input, { target: { value } });
		fireEvent.click(screen.getByRole("button"));
	}
	expect(checkout.quote.mutate).not.toHaveBeenCalled();
	fireEvent.change(input, { target: { value: "37" } });
	fireEvent.click(screen.getByRole("button"));
	expect(checkout.quote.mutate).toHaveBeenCalledWith({ yuan: 37 });
	expect(checkout.order.mutate).not.toHaveBeenCalled();
	checkout.quote.data = { points: 401 };
	rerender(display(<PointsCheckout />));
	expect(screen.getByText("401 点")).toBeTruthy();
	expect(screen.getByText(/充值点数长期有效/)).toBeTruthy();
	fireEvent.click(screen.getByRole("button"));
	checkout.order.isError = true;
	rerender(display(<PointsCheckout />));
	fireEvent.click(screen.getByRole("button"));
	expect(checkout.order.mutate.mock.calls[0]?.[0]).toEqual({
		yuan: 37,
		requestKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
	});
	expect(checkout.order.mutate.mock.calls[1]).toEqual(checkout.order.mutate.mock.calls[0]);
	checkout.order.isError = false;
	checkout.order.data = { points: 401, expiresAt: "2099-01-01T00:00:00Z" };
	rerender(display(<PointsCheckout />));
	expect(screen.getByText(/订单待支付/)).toBeTruthy();
	expect(screen.queryByRole("button")).toBeNull();
});
test("wallet separates storage, credits and expiring grants", () => {
	render(
		display(
			<PointsWallet
				wallet={{
					tier: "free",
					expiresAt: null,
					invitePoints: 100,
					membership: 0,
					purchased: 44,
					gift: 133,
					entries: [{ points: 133, source: "gift", createdAt: "2026-12-01", expiresAt: "2027-01-01" }],
				}}
			/>,
		),
	);
	expect(screen.getByText("177 点")).toBeTruthy();
	expect(screen.queryByText("原有额度")).toBeNull();
	expect(screen.getByText(/2027/)).toBeTruthy();
	expect(screen.getByText("1 MiB / 2 MiB")).toBeTruthy();
	expect(screen.getByText("3 MiB")).toBeTruthy();
});

test("old allowance is counted once and never acquires a made-up expiry", () => {
	render(
		display(
			<PointsWallet
				wallet={{
					tier: "free",
					expiresAt: null,
					invitePoints: 100,
					legacy: 25,
					gift: 500,
					membership: 0,
					purchased: 0,
				}}
			/>,
		),
	);
	expect(screen.getByText("525 点")).toBeTruthy();
	expect(screen.getByText("原有额度")).toBeTruthy();
	expect(screen.getByText("25 点")).toBeTruthy();
	expect(screen.queryByText(/长期有效|到期/)).toBeNull();
});
test("a pending tier conflict explains when to switch without offering a futile retry", () => {
	checkout.order.data = undefined;
	checkout.order.isError = true;
	checkout.order.error = new ApiError({
		status: 409,
		code: "invalid_request",
		message: "Conflict",
		details: { reason: "membership_tier" },
	});
	render(display(<PointsCheckout plan="plus" />));
	expect(screen.getByRole("alert").textContent).toContain("订单失效后再换档");
	expect(screen.queryByRole("button")).toBeNull();
});
test("daily remaining is included once, independently of the original and purchased balances", () => {
	render(
		display(
			<PointsWallet
				wallet={{
					tier: "free",
					daily: { remaining: 11, granted: 20, resetsAt: "2027-01-01" },
					expiresAt: null,
					invitePoints: 20,
					legacy: 4,
					gift: 0,
					membership: 0,
					purchased: 50,
				}}
			/>,
		),
	);
	expect(screen.getByText("65 点")).toBeTruthy();
	expect(screen.getByText("11 点")).toBeTruthy();
	expect(screen.getByText(/不累计/)).toBeTruthy();
});

test("a quoted plan separates its daily allowance from its extra points", () => {
	checkout.order.data = undefined;
	checkout.order.isError = false;
	checkout.order.error = null;
	checkout.quote.data = { points: 5000 };
	render(display(<PointsCheckout plan="pro" dailyPoints={600} />));
	expect(screen.getByText("600 点/天")).toBeVisible();
	expect(screen.getByText("另有 5,000 点 / 30 天")).toBeVisible();
});

test("home truncates to hundredths, preserves small positive balances and keeps precise usage details", () => {
	const wallet = {
		tier: "plus" as const,
		expiresAt: null,
		daily: { granted: 330, remaining: 0.29, resetsAt: "2027-01-01" },
		membership: 100.0099,
		purchased: 0.0001,
		gift: 0,
		invitePoints: 300,
	};
	const { rerender } = render(display(<BalanceSummary wallet={wallet} />));
	expect(screen.getByText("100.3 点")).toBeVisible();
	expect(screen.getByText("0.29")).toBeVisible();
	expect(screen.getByText("<0.01")).toBeVisible();
	expect(screen.getByText("100")).toBeVisible();
	rerender(display(<BalanceSummary wallet={{ ...wallet, daily: { ...wallet.daily, remaining: 0 }, membership: 0 }} />));
	expect(screen.getByText("<0.01 点")).toBeVisible();
	rerender(display(<PointsWallet wallet={wallet} />));
	expect(screen.getByText("100.0099 点")).toBeVisible();
	expect(screen.getByText("0.0001 点")).toBeVisible();
});
