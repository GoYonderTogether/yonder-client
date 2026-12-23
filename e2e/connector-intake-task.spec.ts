import { devices, expect, type Page, test } from "@playwright/test";
import type { ConnectorWatchItem, ItemDetail } from "@yonder/protocol";
import { bot, conversation, isolateChat, message } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
const id = "cnv-import";
const title = "Apple Photos";
const device = {
	connectorId: "apple-photos",
	name: title,
	deviceId: "device-1",
	deviceName: "iPhone",
};
const intake = {
	...device,
	window: { pastDays: 90, futureDays: 0 },
};

async function pausedImport(page: Page, withWindow: boolean) {
	await isolateChat(page, {
		items: [{ ...message("import-01", ""), connectorIntake: intake, taskSession: { id, title } }],
	});
	const item: ItemDetail = {
		id,
		title,
		...(withWindow ? { connectorIntake: intake } : {}),
		source: "conversation",
		state: "paused",
		startedAt: "2026-12-23T08:00:00Z",
		endedAt: null,
		botMemberId: bot.id,
		conversationId: id,
		instruction: null,
		steps: [],
		result: null,
		failureReason: null,
		pausable: false,
		cancellable: false,
	};
	const watch: ConnectorWatchItem = {
		...device,
		sessionId: id,
		online: false,
		status: "paused",
		lastCheckedAt: null,
		lastCheckOutcome: null,
		lastCheckCount: 0,
	};
	await page.route("**/v1/watches", (route) =>
		route.fulfill({ json: { connectors: [watch], schedules: [], goals: [] } }),
	);
	await page.route(`**/v1/items/${id}`, (route) => route.fulfill({ json: item }));
	await page.route(`**/v1/items/${id}/session`, (route) =>
		route.fulfill({ json: { conversation: { ...conversation, id, title, isPrimary: false } } }),
	);
	await page.route(`**/v1/conversations/${id}/messages**`, (route) =>
		route.fulfill({ json: { items: [], hasMore: false, nextCursor: null } }),
	);
}

for (const layout of ["phone", "desktop"] as const) {
	test.describe(layout, () => {
		if (layout === "phone") test.use({ ...phone, deviceScaleFactor: 1 });
		else test.use({ viewport: { width: 1178, height: 758 } });

		for (const source of ["/ai", "/tasks"]) {
			test(`a paused import without messages shows its status and goes back to ${source}`, async ({ page }) => {
				await pausedImport(page, layout === "phone");
				await page.goto(source);
				const opener =
					source === "/ai"
						? page.locator("[data-connector-intake-card]")
						: page.getByRole("button", { name: /Apple 相册/ });
				if (source === "/ai") await expect(opener).toContainText("近 90 天");
				await opener.click();
				await expect(page).toHaveURL(`/tasks/${id}`);
				const detail = page.getByRole("region", { name: "自动整理" });
				await expect(detail).toBeInViewport();
				const subtitle = page.locator("main [data-intake-subtitle]");
				await expect(subtitle).toBeInViewport();
				await expect(subtitle).toContainText("iPhone");
				await expect(detail.getByRole("heading", { name: "整理已暂停" })).toBeVisible();
				await expect(detail).toContainText("设备离线");
				await expect(detail).toContainText("暂无进度记录");
				if (layout === "phone") await expect(subtitle).toContainText("近 90 天");
				else await expect(subtitle).toContainText("首次整理范围未知");
				await page.locator("main").getByRole("button", { name: "返回", exact: true }).click();
				await expect(page).toHaveURL(source);
				await expect(opener).toBeInViewport();
				await expect(detail).toHaveCount(0);
			});
		}
	});
}
