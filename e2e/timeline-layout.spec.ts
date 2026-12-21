import { expect, type Page, test } from "@playwright/test";
import type { MemoryFileContent } from "@yonder/protocol";
import { conversation, isolateChat } from "./chat-fixture.ts";
import { simulateDesktopListHost } from "./fixtures/desktop-list-host.ts";

test.use({ serviceWorkers: "block" });

async function seedTimeline(page: Page, dark: boolean, content = "天气晴朗，选好徒步路线，和朋友约好下周在湖边碰面。") {
	await isolateChat(page, { dark });
	await page.clock.setFixedTime(new Date("2026-12-21T08:30:00Z"));
	const at = "2026-12-21T10:30:00Z";
	await page.route("**/v1/schedules", (route) =>
		route.fulfill({
			json: {
				items: [
					{
						id: "walk",
						conversationId: conversation.id,
						title: "晚间散步",
						kind: "once",
						action: "reminder",
						weekdays: [],
						timezone: "Asia/Shanghai",
						status: "active",
						nextRunAt: at,
						at,
					},
				],
			},
		}),
	);
	const items = Array.from({ length: 36 }, (_, n) => {
		const date = new Date(Date.UTC(2026, 11, 21 - n)).toISOString().slice(0, 10);
		return {
			date,
			state: "ready",
			failure: null,
			digest: { steps: null, places: 0, photos: 0 },
			digestPath: `/digests/day/${date}.md`,
			blocks:
				n === 0
					? []
					: ["整理周末徒步的照片", "在公园附近找到一间新的咖啡馆", "约朋友一起去看展览"].map((title, i) => ({
							type: "entry",
							entry: {
								id: date + i,
								at: `${date}T0${9 - i * 3}:00:00Z`,
								title,
								kind: "ai",
								body: "把这一段路记了下来。",
								media: [],
								mediaCount: 0,
								materials: [],
								tags: [],
								people: [],
								links: [],
								sources: [],
								visibility: "private",
								weight: 2,
								deletable: true,
							},
						})),
		};
	});
	await page.route("**/v1/memory/files/content**", (route) =>
		route.fulfill({
			json: {
				path: new URL(route.request().url()).searchParams.get("path") ?? "",
				title: "当天总结",
				kind: "digest",
				version: 1,
				visibility: "private",
				userEdited: false,
				draft: false,
				limit: { length: 65536, unit: "bytes" },
				updatedBy: "bot:weekly",
				updatedByName: "助手",
				updatedAt: at,
				content,
				sources: [],
				links: [],
			} satisfies MemoryFileContent,
		}),
	);
	return items;
}

const timelineScroll = (page: Page) =>
	page.locator("[data-frame-scroll]").filter({ has: page.locator(".memory-timeline") });

for (const [width, height] of [
	[1470, 799],
	[390, 844],
	[320, 680],
] as const) {
	test.describe(`timeline controls ${width}`, () => {
		test.use({
			viewport: { width, height },
			reducedMotion: "reduce",
			deviceScaleFactor: 2,
			hasTouch: width < 400,
			isMobile: width < 400,
			...(width < 400 ? { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)" } : {}),
		});
		test("date, plans and the scrubber stay clear of shell controls", async ({ page }, info) => {
			const items = await seedTimeline(page, width === 320);
			await page.route("**/v1/memory/days**", (route) => route.fulfill({ json: { items, nextCursor: null } }));
			if (width === 1470) await simulateDesktopListHost(page);
			await page.goto("/memory");
			const pin = page.locator(".memory-pin");
			const rail = page.locator(".memory-rail");
			const oldest = page.locator(".tl-day").first();
			const latest = page.locator(".tl-day").last();
			const pane = page.locator(width < 400 ? '[data-page-layer="side"]' : "[data-detail-pane]");
			const closeDetail = async () => {
				await pane.getByRole("button", { name: width < 400 ? "返回" : "关闭全部", exact: true }).click();
				await expect(pane).toBeHidden();
			};
			const expectLatest = async () => {
				await expect(rail).toHaveAttribute("aria-valuenow", "36");
				await expect(latest).toHaveAttribute("data-day", "2026-12-21");
				await expect(latest).toBeInViewport();
				await expect
					.poll(() => timelineScroll(page).evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
					.toBeLessThan(2);
			};
			await expect(pin.getByRole("button", { name: "接下来" })).toBeVisible();
			await expect(rail).toBeVisible();
			await expect(page.locator(".tl-card").first()).toBeVisible();
			await expectLatest();
			await page.screenshot({ path: info.outputPath("first.png"), animations: "disabled", scale: "css" });
			const date = pin.getByRole("button").first();
			expect(
				await pin.evaluate((el) => {
					const fade = el.parentElement?.querySelector("[data-floating-frame-header]");
					return !fade || Number(getComputedStyle(el).zIndex) > Number(getComputedStyle(fade).zIndex);
				}),
			).toBe(true);
			expect(
				await rail.evaluate((el) => {
					const dock = document.querySelector("[data-mobile-dock]");
					const track = el.getBoundingClientRect();
					return (
						(!dock || track.bottom <= dock.getBoundingClientRect().top) &&
						[...document.querySelectorAll(".tl-day")].every((day) => day.getBoundingClientRect().right <= track.left)
					);
				}),
			).toBe(true);
			await latest.locator(".tl-day-summary").click();
			await expect(pane.getByRole("heading", { name: "当天总结", exact: true })).toBeVisible();
			await closeDetail();
			await expectLatest();
			await rail.press("PageUp");
			await expect(rail).toHaveAttribute("aria-valuenow", "29");
			await page.screenshot({ path: info.outputPath("scrolled.png"), animations: "disabled", scale: "css" });
			await pin.getByRole("button", { name: "接下来" }).click();
			const plans = page.getByRole("dialog", { name: "接下来" });
			await expect(plans.getByRole("button", { name: /晚间散步/ })).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(plans).toBeHidden();
			await date.click();
			await page.locator(".memory-calendar").getByRole("button", { name: "2026年11月", exact: true }).click();
			await page.locator(".memory-calendar").getByRole("button", { name: "11月16日", exact: true }).click();
			await expect(rail).toHaveAttribute("aria-valuenow", "1");
			await expect(date).toHaveText(/11月16日/);
			await expect(oldest).toHaveAttribute("data-day", "2026-11-16");
			await expect(oldest).toBeInViewport();
			const heightAboveDay =
				(await oldest.locator(".tl-day-head").evaluate((el) => el.getBoundingClientRect().top)) -
				(await date.evaluate((el) => el.getBoundingClientRect().bottom));
			expect(heightAboveDay).toBeGreaterThan(0);
			expect(heightAboveDay).toBeLessThan(28);
			await oldest.locator(".tl-card-open").first().click();
			await closeDetail();
			await expect(rail).toHaveAttribute("aria-valuenow", "1");
			await expect(date).toHaveText(/11月16日/);
			await expect(oldest).toBeInViewport();
			await date.click();
			await page.locator(".memory-calendar").getByRole("button", { name: "回到最近" }).click();
			await expectLatest();
			await rail.press("Home");
			await expect(rail).toHaveAttribute("aria-valuenow", "1");
			await expect(oldest).toBeInViewport();
			await rail.press("End");
			await expectLatest();
		});
	});
}

test("prepending history keeps the reader in place and a linked older day wins over the default opening position", async ({
	page,
}) => {
	const items = await seedTimeline(page, false);
	const history = Promise.withResolvers<void>();
	const cursors: (string | null)[] = [];
	await page.route("**/v1/memory/days**", async (route) => {
		const cursor = new URL(route.request().url()).searchParams.get("cursor");
		cursors.push(cursor);
		if (!cursor) return route.fulfill({ json: { items: items.slice(0, 14), nextCursor: "older" } });
		await history.promise;
		return route.fulfill({ json: { items: items.slice(14), nextCursor: null } });
	});
	await page.goto("/memory");
	await expect(page.locator(".memory-rail")).toHaveAttribute("aria-valuenow", "14");
	const scroll = timelineScroll(page);
	const anchor = page.locator("#memory-day-2026-12-08 .tl-card").first();
	const position = () => anchor.evaluate((el) => el.getBoundingClientRect().top);
	try {
		expect(cursors).toEqual([null]);
		await scroll.evaluate((el) => {
			el.scrollTop = 100;
		});
		await expect.poll(() => cursors).toEqual([null, "older"]);
		// Continue reading while the request is in flight.
		await scroll.evaluate((el) => {
			el.scrollTop = 72;
		});
		await expect(anchor).toBeInViewport();
		const before = await position();
		history.resolve();
		await expect(page.locator(".tl-day")).toHaveCount(36);
		await expect.poll(async () => Math.abs((await position()) - before)).toBeLessThan(2);
	} finally {
		history.resolve();
	}
	await page.goto("/memory/timeline#memory-day-2026-11-23");
	await expect(page.locator("#memory-day-2026-11-23 .tl-day-head")).toBeInViewport();
	await expect(page.locator("#memory-day-2026-12-21")).not.toBeInViewport();
	// Focus navigation can scroll without wheel/touch events. Resizing the frame
	// between press and release must not move the button back to the linked day.
	const button = page.locator("#memory-day-2026-11-28 .tl-card-open").first();
	await button.scrollIntoViewIfNeeded();
	await expect(page.locator(".memory-pin button").first()).not.toHaveText(/11月23日/);
	await button.hover();
	await page.mouse.down();
	await page.setViewportSize({ width: 1280, height: 710 });
	await expect(button).toBeInViewport();
	await page.mouse.up();
	await expect(page.locator("[data-detail-pane]")).toBeVisible();
});

test("daily highlights expand in place while the complete journal opens in detail", async ({ page }) => {
	const items = await seedTimeline(
		page,
		false,
		`确定徒步路线，备好补给。

## 09:30 湖边集合

> 下雨就走短线。

- 带水
- 准备路餐
- 备好登山杖
- 带上雨具

## 行程

- **8** 公里
- **3** 小时

---

备用路线经过竹林。`,
	);
	await page.route("**/v1/memory/days**", (route) =>
		route.fulfill({ json: { items: items.slice(0, 1), nextCursor: null } }),
	);
	await page.goto("/memory");
	const day = page.locator(".tl-day");
	await expect(day.getByRole("heading", { name: "湖边集合" })).toBeVisible();
	await expect(day.locator("blockquote")).toHaveText("“下雨就走短线。”");
	await expect(day.locator("dd")).toHaveText(["8", "3"]);
	await expect(day.locator("ul li")).toHaveCount(2);
	const toggle = day.getByRole("button", { name: "展开其余 2 条" });
	await toggle.click();
	await expect(day.getByText("带上雨具")).toBeVisible();
	await day.getByRole("button", { name: "收起", exact: true }).click();
	await expect(day.getByText("带上雨具")).toBeHidden();
	await expect(day.getByText("备用路线经过竹林。")).toHaveCount(0);
	await day.getByRole("button", { name: /当天总结/ }).click();
	await expect(page.locator("[data-detail-pane]").getByText("备用路线经过竹林。")).toBeVisible();
});
