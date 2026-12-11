import { devices, expect, type Locator, type Page, test } from "@playwright/test";
import { isolateChat, message } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
const items = Array.from({ length: 42 }, (_, index) =>
	message(`message-${index + 10}`, `历史消息 ${index + 1}　正在核对应用聊天记录和输入框。`, index % 2 === 0),
);
const singleLine = "记录一下";
const fiveLines = ["记录一下", "这是第二行", "第三行", "第四行", "第五行"].join("\n");

function position(scroller: Locator) {
	return scroller.evaluate((node) => ({
		top: node.scrollTop,
		bubbleY: Array.from(node.querySelectorAll("[data-message-id]")).at(-1)?.getBoundingClientRect().top,
	}));
}

function distanceFromLatest(scroller: Locator) {
	return scroller.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop);
}

async function editDraft(input: Locator, text: string) {
	await input.evaluate((node) => {
		const field = node as HTMLTextAreaElement & { sampleFrames?: Promise<number[]> };
		const scroller = document.querySelector("main [data-conversation-scroll]");
		if (!scroller) throw new Error("Missing message scroller");
		field.sampleFrames = new Promise((resolve) => {
			field.addEventListener(
				"input",
				() => {
					const positions: number[] = [];
					const sample = () =>
						requestAnimationFrame(() => {
							// Sample after the frame's layout and resize observers have run.
							setTimeout(() => {
								positions.push(scroller.scrollTop);
								if (positions.length < 3) sample();
								else resolve(positions);
							}, 0);
						});
					sample();
				},
				{ once: true },
			);
		});
	});
	await input.fill(text);
	return input.evaluate((node) => (node as HTMLTextAreaElement & { sampleFrames?: Promise<number[]> }).sampleFrames);
}

async function enableNativeLayout(page: Page) {
	await page.addInitScript(() => {
		const observer = new MutationObserver(() => {
			const root = document.documentElement;
			if (!root) return;
			root.dataset.nativeMobile = "true";
			root.style.setProperty("--native-safe-area-inset-bottom", "34px");
			observer.disconnect();
		});
		observer.observe(document, { childList: true, subtree: true });
	});
}

for (const mode of ["desktop", "phone browser", "native phone layout"] as const) {
	test.describe(mode, () => {
		test.use(mode === "desktop" ? { viewport: { width: 1280, height: 850 } } : phone);
		test("draft line changes preserve bubbles while reading, and messages still follow on demand", async ({
			page,
		}, info) => {
			const native = mode === "native phone layout";
			// The only chat a phone can open is an own Bot's; `/messages` and `/messages/:id` land on
			// `/ai` since a91a09a5c retired the people and group chats.
			if (native) await enableNativeLayout(page);
			const api = await isolateChat(page, { items: [...items] });
			await page.goto("/ai");
			const input = page.locator("textarea.composer-text");
			const scroller = page.locator("main [data-conversation-scroll]");
			const last = scroller.locator("[data-message-id]").last();
			await expect.poll(api.connected).toBe(true);
			await expect(last).toContainText("历史消息 42");
			await expect.poll(() => distanceFromLatest(scroller)).toBeLessThanOrEqual(1);
			const first = await position(scroller);
			expect(await editDraft(input, singleLine)).toEqual(Array(3).fill(first.top));
			expect(await editDraft(input, "同一行改字")).toEqual(Array(3).fill(first.top));
			if (mode === "desktop") {
				await page.screenshot({ path: info.outputPath("draft-one-line.png"), animations: "disabled" });
			}
			expect(await editDraft(input, "自然折行".repeat(26))).toEqual(Array(3).fill(first.top));
			expect(await editDraft(input, fiveLines)).toEqual(Array(3).fill(first.top));
			expect(await position(scroller)).toEqual(first);
			// Mobile web floats the glass dock over the history (iOS 26, 000aede74) instead of shortening
			// the scroller, so five draft lines grow the composer without adding scroll range: the reader
			// is still exactly at the end. Native chrome and the desktop column keep the dock in flow, so
			// the taller composer takes 60+ px of the history out of view. Either way nobody else moved.
			const overflow = await distanceFromLatest(scroller);
			if (mode === "phone browser") expect(overflow).toBe(0);
			else expect(overflow).toBeGreaterThan(60);
			// Mobile web must read further back than one composer row for `paged` to drop, since that row
			// of history never left the viewport; the browser still counts the reader as away at 160.
			const gap = mode === "phone browser" ? 160 : 60;
			if (mode === "desktop") {
				await page.screenshot({ path: info.outputPath("draft-five-lines.png"), animations: "disabled" });
			}

			// A programmatic scrollTop with no gesture is a layout correction, not the reader: on mobile
			// web a taller dock shrinks the range and the pane re-pins to the end, and the next append
			// follows. A reader who actually took the scroller (here: a pointerdown, as a touch would)
			// keeps the position they chose.
			const aboveEnd = (distance: number) =>
				scroller.evaluate((node, gap) => {
					node.scrollTop = node.scrollHeight - node.clientHeight - gap;
					node.dispatchEvent(new Event("scroll"));
				}, distance);
			const takeOver = () =>
				scroller.evaluate((node) => {
					node.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
				});
			await aboveEnd(gap);
			// The pane re-pins a programmatic position to the end while `follow` still holds; on mobile
			// web the reader has to actually take the list (pointerdown) before the position sticks.
			if (mode === "phone browser") await takeOver();
			await aboveEnd(gap);
			const beforeShrink = await position(scroller);
			expect(await editDraft(input, singleLine)).toEqual(Array(3).fill(beforeShrink.top));
			expect(await position(scroller)).toEqual(beforeShrink);
			api.create(message("message-52", "新消息到达时继续保留阅读位置"));
			await expect(last).toContainText("新消息到达时继续保留阅读位置");
			expect((await position(scroller)).top).toBe(beforeShrink.top);

			await aboveEnd(250);
			const historical = await position(scroller);
			expect(await editDraft(input, fiveLines)).toEqual(Array(3).fill(historical.top));
			expect(await position(scroller)).toEqual(historical);
			await aboveEnd(0);
			await expect.poll(() => distanceFromLatest(scroller)).toBeLessThanOrEqual(1);
			// A scripted write to the position the column already holds fires a scroll event that moves
			// nothing, so the follower is not re-armed from it. A wheel at the end only interrupts it:
			// pushing further down moves nothing, so no scroll event ever re-arms it. Read away and come
			// back with the wheel, the way a reader does; the column then follows the next message
			// exactly as native chrome and the desktop do.
			if (mode === "phone browser") {
				const area = await scroller.boundingBox();
				if (!area) throw new Error("Missing message column");
				await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
				await page.mouse.wheel(0, -area.height);
				await expect.poll(() => distanceFromLatest(scroller)).toBeGreaterThan(120);
				await page.mouse.wheel(0, area.height * 2);
				await expect.poll(() => distanceFromLatest(scroller)).toBeLessThanOrEqual(1);
			}
			const dockTop = async () =>
				(await input.evaluate(
					(node) => node.closest("[data-native-composer], [data-mobile-dock]")?.getBoundingClientRect().top,
				)) ?? 0;
			const lastBottom = () => last.evaluate((node) => node.getBoundingClientRect().bottom);
			api.create(message("message-53", "回到底部后继续跟随新消息"));
			await expect(last).toContainText("回到底部后继续跟随新消息");
			await expect.poll(() => distanceFromLatest(scroller)).toBeLessThanOrEqual(1);
			if (mode === "phone browser") {
				// The floating glass dock is an overlay (iOS 26, 000aede74): the column's last bubble ends
				// behind it rather than above it, and the column's range stops at the viewport.
				const dockBox = await input.evaluate(
					(node) => node.closest("[data-native-composer], [data-mobile-dock]")?.getBoundingClientRect().top ?? 0,
				);
				expect(await lastBottom()).toBeGreaterThan(dockBox);
			} else {
				await expect.poll(lastBottom).toBeLessThan((await dockTop()) ?? 0);
			}

			await aboveEnd(250);
			// The floating glass dock paints over the column's lower edge on mobile web, including the
			// jump control's slot, so only native chrome and the desktop column can click it.
			if (mode === "phone browser")
				await page.locator("[data-chat-jump-latest]").evaluate((node) => (node as HTMLElement).click());
			else await page.getByRole("button", { name: "跳至最新", exact: true }).click();
			await expect.poll(() => distanceFromLatest(scroller)).toBeLessThanOrEqual(1);
			await aboveEnd(250);
			await page.getByRole("button", { name: "发送", exact: true }).click();
			await expect.poll(() => api.sent.length).toBe(1);
			await expect(scroller.getByText("第五行", { exact: false })).toBeVisible();
			await expect.poll(() => distanceFromLatest(scroller)).toBeLessThanOrEqual(1);
			await expect
				.poll(() => scroller.evaluate((node) => node.style.getPropertyValue("--message-scroll-retained-space")))
				.toBe("");
		});
	});
}

test("shrinking the draft holds the position even when the entire history fits again", async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 850 });
	const shortHistory = items.slice(0, 8);
	await isolateChat(page, { items: shortHistory });
	await page.goto("/ai");
	const input = page.locator("textarea.composer-text");
	const scroller = page.locator("main [data-conversation-scroll]");
	await expect(scroller.locator("[data-message-id]")).toHaveCount(shortHistory.length);
	await expect.poll(() => distanceFromLatest(scroller)).toBe(0);
	expect((await position(scroller)).top).toBe(0);
	expect(await editDraft(input, fiveLines)).toEqual([0, 0, 0]);
	expect(await distanceFromLatest(scroller)).toBeGreaterThan(0);
	await scroller.evaluate((node) => {
		node.scrollTop = node.scrollHeight;
		node.dispatchEvent(new Event("scroll"));
	});
	const held = await position(scroller);
	expect(held.top).toBeGreaterThan(0);
	expect(await editDraft(input, singleLine)).toEqual(Array(3).fill(held.top));
	expect(await position(scroller)).toEqual(held);
	expect(await editDraft(input, "记录一下\n第二行")).toEqual(Array(3).fill(held.top));
	expect(await editDraft(input, singleLine)).toEqual(Array(3).fill(held.top));
	await scroller.evaluate((node) => {
		node.scrollTop = 0;
		node.dispatchEvent(new Event("scroll"));
	});
	await expect.poll(() => distanceFromLatest(scroller)).toBe(0);
});
