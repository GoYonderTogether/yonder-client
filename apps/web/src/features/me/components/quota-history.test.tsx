// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { PointHistory } from "./quota-history.tsx";

const next = vi.fn();
vi.mock("@yonder/ui-data", () => ({
	useConversations: () => ({ data: { items: [] } }),
	usePerson: () => undefined,
	useQuotaLedger: () => ({
		data: {
			pages: [
				{
					items: [
						{ id: "purchase", at: "2026-12-20T01:00Z", kind: "adjust", note: "充值点数", amount: 200000, pool: "main" },
						{
							id: "daily",
							at: "2026-12-19T20:00Z",
							kind: "grant_monthly",
							dailyPeriod: "2026-12-20",
							amount: 3000000,
							pool: "main",
						},
						{ id: "grant", at: "2026-12-20T03:00Z", kind: "adjust", note: "internal-only", amount: 1, pool: "main" },
						{
							id: "spending",
							at: "2026-12-20T03:00Z",
							kind: "consume",
							note: "internal-only",
							amount: 1110000,
							pool: "main",
						},
						{
							id: "legacy",
							at: "2026-12-20T03:00Z",
							kind: "adjust",
							note: "internal-only",
							amount: 1110000,
							pool: "legacy",
						},
					],
				},
			],
		},
		hasNextPage: true,
		fetchNextPage: next,
	}),
	useUsageRuns: () => ({
		data: {
			pages: [
				{
					items: [
						{
							id: "run",
							title: "剪辑会议视频",
							pool: "main",
							cost: 12345,
							points: 1.2345,
							purpose: "chat",
							ok: true,
							at: "2026-12-20T02:00Z",
						},
					],
				},
			],
		},
	}),
}));
test("history merges task debits and main ledger credits, filters by origin and keeps internal annotations private", () => {
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<PointHistory />
		</I18nextProvider>,
	);
	expect(screen.getAllByText(/^[+-].* 点$/).map((item) => item.textContent)).toEqual([
		"+0.0001 点",
		"-1.2345 点",
		"+20 点",
		"+300 点",
	]);
	expect(screen.queryByText(/internal-only|200000|3000000/)).toBeNull();
	expect(screen.getByText("充值点数")).toBeTruthy();
	fireEvent.click(screen.getByRole("radio", { name: "消耗" }));
	expect(screen.queryByText("充值点数")).toBeNull();
	expect(screen.getByText("剪辑会议视频")).toBeTruthy();
	fireEvent.click(screen.getByRole("radio", { name: "获得" }));
	expect(screen.queryByText("剪辑会议视频")).toBeNull();
	expect(screen.getByText("每日赠送")).toBeTruthy();
	fireEvent.click(screen.getByRole("button"));
	expect(next).toHaveBeenCalledOnce();
});
