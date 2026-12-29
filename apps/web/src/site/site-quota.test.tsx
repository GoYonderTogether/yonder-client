// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { SiteQuota } from "./site-quota.tsx";

const account = { memberId: "account-one", maskedPhone: "138 ···· 0000", hasInviter: true };
const membership = {
	checkout: "alipay",
	providers: ["alipay"],
	plans: [{ id: "plus", dailyPoints: 400, monthlyPoints: 1000 }],
	packs: [],
	wallet: { tier: "free", gift: 0, membership: 0, purchased: 10 },
};
const quota = { memberId: account.memberId, membership };
const offer = { amountMinor: 6900, currency: "CNY", points: 1000, dailyPoints: 400, provider: "alipay" };
const receipt = {
	...offer,
	id: "ord_fixture",
	status: "pending",
	expiresAt: "2099-01-01T00:00:00Z",
	action: { type: "redirect", url: "https://openapi.alipay.com/gateway.do?sign=fixture" },
};
const path = "/v1/auth/site/quota";
afterEach(() => {
	localStorage.clear();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

test("site checkout scopes orders to the signed-in account and confirms a return using a receipt", async () => {
	let paid = false;
	const request = vi.fn(async (url: string, init: RequestInit) => {
		const headers = new Headers(init.headers);
		expect(headers.get("X-Yonder-Member")).toBe(account.memberId);
		expect(headers.get("X-Yonder-Site")).toBe("checkout");
		expect(init.credentials).toBe("same-origin");
		if (url === path) return Response.json(quota);
		if (url === `${path}/quote`) return Response.json(offer);
		if (url === `${path}/orders`) return Response.json(receipt);
		if (url === `${path}/orders/ord_fixture`)
			return Response.json(paid ? { ...receipt, status: "paid", fulfilled: true } : receipt);
		throw Error("Unexpected site request");
	});
	vi.stubGlobal("fetch", request);
	const open = vi.spyOn(window, "open").mockReturnValue(null);
	const page = render(<SiteQuota account={account} en={false} />);
	const pay = await screen.findByRole("button", { name: /支付宝付款/ });
	expect(pay.querySelector("img")).toBeVisible();
	fireEvent.click(pay);
	await waitFor(() => expect(open).toHaveBeenCalledOnce());
	const key = "yonder.site.point-order.account-one";
	expect(localStorage.getItem(key)).toContain(receipt.id);
	expect(localStorage.getItem(key)).not.toContain("gateway.do");
	page.unmount();
	paid = true;
	render(<SiteQuota account={account} en={false} />);
	expect(await screen.findByText("点数已到账")).toBeVisible();
	expect(localStorage.getItem(key)).toBeNull();
	const orders = request.mock.calls.filter(([url]) => url === `${path}/orders`);
	expect(orders).toHaveLength(1);
	expect(JSON.parse(String(orders[0]?.[1].body))).toEqual({
		plan: "plus",
		amountMinor: 6900,
		requestKey: expect.any(String),
	});
	expect(request.mock.calls.filter(([url]) => url === path)).toHaveLength(3);
});

test("a different member cannot recover another member's order or buy against a mismatched account", async () => {
	const request = vi.fn(async () => Response.json(quota));
	vi.stubGlobal("fetch", request);
	render(<SiteQuota account={{ ...account, memberId: "account-two" }} en={false} />);
	expect(await screen.findByRole("alert")).toBeVisible();
	expect(request).toHaveBeenCalledOnce();
	expect(screen.queryByRole("radio")).toBeNull();
});

test("point top-ups use the selected amount without placing an order or quoting a disabled catalog", async () => {
	const request = vi.fn(async (url: string, init: RequestInit) => {
		if (url === path) return Response.json(quota);
		const selection = JSON.parse(String(init.body));
		return Response.json(
			selection.yuan ? { amountMinor: selection.yuan * 100, points: 100, currency: "CNY", provider: "alipay" } : offer,
		);
	});
	vi.stubGlobal("fetch", request);
	const page = render(<SiteQuota account={account} en={false} />);
	fireEvent.click(await screen.findByRole("radio", { name: "充值" }));
	fireEvent.click(screen.getByRole("button", { name: /^¥10$/ }));
	expect(await screen.findByRole("button", { name: /支付宝付款.*10/ })).toBeVisible();
	expect(request.mock.calls.some(([url]) => url === `${path}/orders`)).toBe(false);
	page.unmount();
	request.mockClear().mockResolvedValue(Response.json({ ...quota, membership: { ...membership, providers: [] } }));
	render(<SiteQuota account={account} en={false} />);
	await screen.findByText(/暂.*(购买|开通|支持|支付)/);
	expect(request).toHaveBeenCalledOnce();
});
