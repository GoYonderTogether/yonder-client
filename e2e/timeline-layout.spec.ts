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
								tags: ["主线:周末"],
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

for (const [width, height, native] of [
	[1470, 799],
	[390, 844],
	[375, 812, true],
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
			if (native) {
				await page.addInitScript(() => {
					document.addEventListener("DOMContentLoaded", () => {
						document.documentElement.dataset.nativeMobile = "true";
						document.documentElement.style.setProperty("--native-safe-area-inset-top", "44px");
						document.documentElement.style.setProperty("--native-safe-area-inset-bottom", "34px");
					});
				});
			}
			await page.goto("/memory");
			const actions = page.locator("[data-memory-action]");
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
				await expect(latest.locator(".tl-day-calendar")).toHaveText("12月21日");
				await expect(latest).toHaveAttribute("data-day", "2026-12-21");
				await expect(latest).toBeInViewport();
				await expect
					.poll(() => timelineScroll(page).evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
					.toBeLessThan(2);
			};
			await expect(actions.getByRole("button", { name: "接下来" })).toBeVisible();
			await expect(rail).toBeVisible();
			await expect(page.locator(".tl-card").first()).toBeVisible();
			await expectLatest();
			await page.screenshot({ path: info.outputPath("first.png"), animations: "disabled", scale: "css" });
			const date = oldest.locator(".tl-day-calendar");
			const modes = page.getByRole("navigation", { name: "记忆视图" });
			const time = modes.getByRole("button", { name: "时间线" });
			const stories = modes.getByRole("button", { name: "人生主线" });
			await expect(time).toHaveAttribute("aria-current", "page");
			await expect(modes.locator("[data-liquid-lens]")).toBeVisible();
			if (width < 400) {
				await expect(page.locator("[data-shell-topbar] .memory-modes")).toHaveCount(1);
				await expect(page.locator("[data-shell-topbar]").getByRole("heading", { name: "时间线" })).toHaveCount(0);
				await expect(page.locator("[data-shell-topbar]").getByRole("button", { name: "文件" })).toBeVisible();
				const box = await modes.boundingBox();
				expect(box && box.x + box.width / 2).toBeCloseTo(width / 2, 0);
			}
			await stories.click();
			await expect(stories).toHaveAttribute("aria-current", "page");
			await page.locator('.memory-story-row[data-story="周末"] .memory-story-name').click();
			await actions.getByRole("button", { name: "所有主线" }).click();
			await time.click();
			await expectLatest();
			await expect(page.locator(".memory-pin, .memory-date")).toHaveCount(0);
			await expect(page.locator(".tl-day > .tl-day-head > .tl-day-calendar")).toHaveCount(items.length);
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
			await actions.getByRole("button", { name: "接下来" }).click();
			const plans = page.getByRole("dialog", { name: "接下来" });
			await expect(plans.getByRole("button", { name: /晚间散步/ })).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(plans).toBeHidden();
			await page.locator("#memory-day-2026-12-14 .tl-day-calendar").click();
			const current = page.locator(".memory-calendar [aria-current=date]");
			await expect(current).toHaveAccessibleName("12月14日");
			expect(await current.evaluate((el) => el.clientWidth === el.clientHeight)).toBe(true);
			await page.locator(".memory-calendar").getByRole("button", { name: "2026年11月", exact: true }).click();
			await page.locator(".memory-calendar").getByRole("button", { name: "11月16日", exact: true }).click();
			await expect(rail).toHaveAttribute("aria-valuenow", "1");
			await expect(date).toHaveText(/11月16日/);
			await expect(oldest).toHaveAttribute("data-day", "2026-11-16");
			await expect(oldest).toBeInViewport();
			const scroll = timelineScroll(page);
			const top = await scroll.evaluate(
				(el) => el.getBoundingClientRect().top + (Number.parseFloat(getComputedStyle(el).scrollPaddingTop) || 0),
			);
			if (native) expect(top).toBeGreaterThan(85);
			const heading = oldest.locator(".tl-day-head");
			const initial = await heading.evaluate((el) => el.getBoundingClientRect().top);
			expect(initial - top).toBeGreaterThanOrEqual(0);
			expect(initial - top).toBeLessThan(28);
			await scroll.evaluate((el) => {
				el.scrollTop += 48;
			});
			await expect.poll(() => heading.evaluate((el) => el.getBoundingClientRect().top)).toBeCloseTo(top, 0);
			const next = page.locator(".tl-day").nth(1);
			const untilNext = (await next.evaluate((el) => el.getBoundingClientRect().top)) - top;
			await scroll.evaluate((el, distance) => {
				el.scrollTop += distance;
			}, untilNext + 32);
			await expect
				.poll(() => next.locator(".tl-day-head").evaluate((el) => el.getBoundingClientRect().top))
				.toBeCloseTo(top, 0);
			await expect.poll(() => heading.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(top);
			await expect(rail).toHaveAttribute("aria-valuenow", "2");
			await rail.press("Home");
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
		if (width === 390 || width === 1470) {
			test("a dense story axis opens the original shared event on its selected track", async ({ page }) => {
				const items = await seedTimeline(page, false);
				const day = items[1];
				const source = day?.blocks[0];
				if (!day || !source) throw new Error("missing sample day");
				day.blocks = Array.from({ length: 20 }, (_, i) => ({
					type: "entry",
					entry: {
						...source.entry,
						id: `map-${i}`,
						title: `我核对了第 ${i + 1} 张星图`,
						at: `${day.date}T09:${String(i).padStart(2, "0")}:00`,
						weight: i === 0 ? 3 : 2,
						tags: i === 19 ? ["主线:天文观测", "主线:星图校对", "主线：星图校对"] : ["主线:星图校对"],
					},
				}));
				await page.route("**/v1/memory/days**", (route) =>
					route.fulfill({ json: { items: items.slice(0, 2), nextCursor: null } }),
				);
				await page.goto("/memory");
				const stories = page.locator(".memory-modes").getByRole("button", { name: "人生主线" });
				if (width === 390) await stories.tap();
				else await stories.click();
				const axis = page.locator(".memory-stories");
				const track = axis.locator('.memory-story-row[data-story="星图校对"]');
				const points = track.locator(".memory-story-node");
				await expect(points).toHaveCount(20);
				expect(
					await points.evaluateAll((nodes, vertical) => {
						const boxes = nodes.map((node) => node.getBoundingClientRect());
						return boxes.every((box, index) => {
							const previous = boxes[index - 1];
							return !previous || (vertical ? box.top >= previous.bottom - 1 : box.left >= previous.right - 1);
						});
					}, width === 390),
				).toBe(true);
				await expect(axis.locator('[data-event-id="map-19"]')).toHaveCount(2);
				await expect(track.locator(".memory-story-name")).toBeInViewport();
				const point = track.locator('[data-event-id="map-19"]');
				await expect(point).toBeInViewport();
				if (width === 390) {
					await expect(axis).toHaveClass(/memory-stories-vertical/);
					const scroll = timelineScroll(page);
					const atEnd = () => scroll.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
					await expect.poll(atEnd).toBeLessThan(2);
					const head = track.locator(".memory-story-name");
					const y = await head.evaluate((el) => el.getBoundingClientRect().top);
					await scroll.evaluate((el) => {
						el.scrollTop -= 120;
					});
					await expect.poll(atEnd).toBeGreaterThan(40);
					await expect.poll(() => head.evaluate((el) => el.getBoundingClientRect().top)).toBeCloseTo(y, 0);
					await page.setViewportSize({ width: height, height: width });
					await expect(axis).toHaveClass(/memory-stories-horizontal/);
					await expect(point).toBeInViewport();
					await page.setViewportSize({ width, height });
					await expect(axis).toHaveClass(/memory-stories-vertical/);
					await expect.poll(atEnd).toBeLessThan(2);
					await point.tap();
				} else {
					await point.hover();
					await expect(page.getByRole("tooltip")).toContainText("我核对了第 20 张星图");
					await expect(axis.locator('[data-event-id="map-19"][data-active]')).toHaveCount(2);
					await point.click();
				}
				await expect(page.locator(".memory-story-heading")).toContainText("星图校对");
				await expect(page.locator("#memory-entry-map-19")).toBeInViewport();
				await expect(page.locator(".tl-day .tl-card")).toHaveCount(20);
			});
		}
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
	await expect(page.locator("#memory-day-2026-11-23 .tl-day-head")).not.toBeInViewport();
	await button.hover();
	await page.mouse.down();
	await page.setViewportSize({ width: 1280, height: 710 });
	await expect(button).toBeInViewport();
	await page.mouse.up();
	await expect(page.locator("[data-detail-pane]")).toBeVisible();
});

test("snow follows the observed period, leaves with the event and respects reduced motion", async ({ page }) => {
	const items = await seedTimeline(page, false);
	const day = items[12];
	if (!day) throw new Error("missing sample day");
	const [morning, noon, afternoon] = day.blocks;
	if (!morning || !noon || !afternoon) throw new Error("missing sample events");
	Object.assign(morning.entry, { at: `${day.date}T09:56:00`, endsAt: `${day.date}T12:27:00`, tags: ["天气:上午有雪"] });
	noon.entry.at = `${day.date}T12:28:00`;
	afternoon.entry.at = `${day.date}T15:30:00`;
	await page.route("**/v1/memory/days**", (route) => route.fulfill({ json: { items, nextCursor: null } }));
	await page.goto("/memory");
	const layer = page.locator(`#memory-entry-${morning.entry.id} .tl-snow`);
	await expect(page.locator(".tl-snow")).toHaveCount(1);
	await expect(layer).not.toBeInViewport();
	await layer.scrollIntoViewIfNeeded();
	await expect(layer).toHaveAttribute("data-visible");
	await expect(layer).toHaveCSS("pointer-events", "none");
	expect(await layer.evaluate((el) => getComputedStyle(el, "::before").animationName)).toBe("tl-snowfall");
	await timelineScroll(page).evaluate((el) => {
		el.scrollTop = 0;
	});
	await expect(layer).not.toHaveAttribute("data-visible");
	await page.emulateMedia({ reducedMotion: "reduce" });
	await expect(layer).toBeHidden();
});

test("the daily excerpt opens the complete journal without repeating its sections on the timeline", async ({
	page,
}) => {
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
		route.fulfill({ json: { items: items.slice(0, 2), nextCursor: null } }),
	);
	await page.goto("/memory");
	const today = page.locator("#memory-day-2026-12-21");
	await expect(today.getByRole("button", { name: /阶段性总结/ })).toBeVisible();
	await expect(today.getByRole("heading", { name: "湖边集合" })).toHaveCount(0);
	const day = page.locator("#memory-day-2026-12-20");
	await expect(day.locator(":scope > .tl-day-head")).toHaveCount(1);
	await expect(day.locator(".tl-day-summary")).toHaveText("确定徒步路线，备好补给。");
	await expect(day.getByText("当天总结")).toHaveCount(0);
	await expect(day.getByText("带上雨具")).toHaveCount(0);
	await expect(day.getByText("备用路线经过竹林。")).toHaveCount(0);
	await day.getByRole("button", { name: /当天总结/ }).click();
	await expect(page.locator("[data-detail-pane] blockquote")).toHaveText("“下雨就走短线。”");
	await expect(page.locator("[data-detail-pane]").getByText("带上雨具")).toBeVisible();
	await expect(page.locator("[data-detail-pane]").getByText("备用路线经过竹林。")).toBeVisible();
});

test("the calendar, rail and sticky date agree after returning to today and scrolling away", async ({ page }) => {
	const items = await seedTimeline(page, false);
	await page.route("**/v1/schedules", (route) => route.fulfill({ json: { items: [] } }));
	await page.route("**/v1/memory/days**", (route) => route.fulfill({ json: { items, nextCursor: null } }));
	await page.goto("/memory");
	const rail = page.locator(".memory-rail");
	const checkDate = async (day: number) => {
		const label = `12月${day}日`;
		const date = page.locator(`#memory-day-2026-12-${day} .tl-day-calendar`);
		await expect(date).toHaveText(label);
		await expect(rail.locator(".memory-current strong")).toHaveText(String(day));
		await date.click();
		await expect(page.locator(".memory-calendar [aria-current=date]")).toHaveAccessibleName(label);
	};
	await checkDate(21);
	await page.locator(".memory-calendar").getByRole("button", { name: "12月20日", exact: true }).click();
	await checkDate(20);
	await page.keyboard.press("Escape");
	await page.locator("[data-memory-action]").getByRole("button", { name: "今天" }).click();
	await checkDate(21);
	await page.keyboard.press("Escape");
	await timelineScroll(page).evaluate((el) => {
		el.scrollTop -= 750;
	});
	await expect(rail.locator(".memory-current strong")).not.toHaveText("21");
	await timelineScroll(page).evaluate((el) => {
		el.scrollTop = el.scrollHeight;
	});
	await checkDate(21);
});
