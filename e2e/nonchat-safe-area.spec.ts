import { expect, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";
import { expectHeaderFade, expectSolidSurface } from "./fixtures/surface.ts";

for (const native of [false, true]) {
	test.describe(native ? "native mobile" : "desktop", () => {
		test.use(
			native
				? {
						viewport: { width: 390, height: 844 },
						isMobile: true,
						hasTouch: true,
						userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)",
					}
				: { viewport: { width: 1280, height: 900 } },
		);
		test("primary pages share a fixed safe-area fade while legal pages keep their own chrome", async ({
			page,
		}, info) => {
			const safeTop = native ? 59 : 0;
			await page.emulateMedia({ reducedMotion: "reduce" });
			if (native) {
				await page.addInitScript((top) => {
					const observer = new MutationObserver(() => {
						const root = document.documentElement;
						if (!root) return;
						root.dataset.nativeMobile = "true";
						root.style.setProperty("--native-safe-area-inset-top", `${top}px`);
						root.style.setProperty("--native-safe-area-inset-bottom", "34px");
						observer.disconnect();
					});
					observer.observe(document, { childList: true, subtree: true });
				}, safeTop);
			}
			await isolateChat(page, {
				dark: native,
				items: Array.from({ length: 40 }, (_, index) =>
					message(`m-${index}`, `第 ${index} 条消息，检查顶部安全区。`, index % 2 === 0),
				),
			});
			// The AI page is the Bot chat; a conversation is opened from it by URL.
			await page.route("**/v1/conversations", (route) =>
				route.fulfill({
					json: {
						items: Array.from({ length: 35 }, (_, index) => ({
							...conversation,
							id: index === 0 ? conversation.id : `conversation-${index}`,
							kind: index === 0 ? "direct" : "group",
							isPrimary: index === 0,
							title: index === 0 ? null : `项目讨论 ${index}`,
						})),
					},
				}),
			);
			await page.goto("/ai");
			await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", native ? "mobile" : "wide");
			// The chat's own header is the page chrome: it carries the safe-area inset as its own padding.
			const header = page.locator("[data-floating-frame-header]").first();
			const scroller = header.locator("xpath=following-sibling::*[@data-frame-scroll]");
			await expect(scroller.getByRole("log")).toBeVisible();
			const heading = header.locator("[data-chat-agent-title]");
			await expect(heading).toBeVisible();
			const avatar = heading.locator("[data-chat-agent-avatar]");
			await expect(avatar).toBeVisible();
			const initialAvatar = await avatar.boundingBox();
			const fadeTop = await expectHeaderFade(header, safeTop);
			const initialBox = await header.boundingBox();
			const surface = await header.evaluate((node) => getComputedStyle(node, "::before").backgroundColor);
			const scrollTop = await scroller.evaluate((element) => {
				element.scrollTop = 40;
				return element.scrollTop;
			});
			expect(scrollTop).toBe(40);
			expect(await avatar.boundingBox()).toEqual(initialAvatar);
			await page.screenshot({ path: info.outputPath("messages-list.png"), animations: "disabled" });
			const top = await header.evaluate((element) => Number.parseFloat(getComputedStyle(element).paddingTop));
			expect(top).toBeCloseTo(native ? safeTop : 4.4, 0);
			expect(fadeTop).toBeCloseTo(safeTop, 0);
			expect(await header.boundingBox()).toEqual(initialBox);
			expect(await expectHeaderFade(header, safeTop)).toBeCloseTo(fadeTop, 0);

			for (const path of ["/tasks", "/memory"]) {
				await page.goto(path);
				const bars = page.locator("[data-edge-fade]:visible");
				await expect(bars).toHaveCount(path === "/memory" && !native ? 2 : 1);
				for (const bar of await bars.all()) {
					await expectHeaderFade(bar, safeTop);
					if (native || path === "/tasks") {
						expect(await bar.evaluate((node) => getComputedStyle(node, "::before").backgroundColor)).toBe(surface);
					}
					const bounds = await bar.evaluate((node) => {
						const box = node.getBoundingClientRect();
						const scroll = node.nextElementSibling;
						if (!scroll) throw new Error("Missing primary page scroll view");
						return {
							height: box.height,
							reserved: parseFloat(getComputedStyle(scroll).paddingTop),
							anchor: parseFloat(getComputedStyle(scroll).scrollPaddingTop),
							top: scroll.getBoundingClientRect().top - box.top,
						};
					});
					expect(bounds.top).toBeCloseTo(0, 0);
					expect(bounds.height).toBeGreaterThan(safeTop);
					expect(bounds.reserved).toBeCloseTo(bounds.height, 0);
					expect(bounds.anchor).toBeCloseTo(bounds.height, 0);
				}
			}

			// The legal document keeps its own header and the same top inset.
			await page.goto("/privacy");
			const legal = page.locator("[data-native-legal-header]");
			await expect(legal.getByRole("button")).toBeVisible();
			await page.evaluate(() => window.scrollTo(0, 158));
			await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(158);
			await page.screenshot({ path: info.outputPath("privacy.png"), animations: "disabled" });
			await expectSolidSurface(legal);
			await expect(legal.locator("[data-chat-agent-avatar]")).toHaveCount(0);
			expect(await legal.evaluate((element) => getComputedStyle(element, "::before").content)).toBe("none");
			expect(await legal.evaluate((element) => getComputedStyle(element).paddingTop)).toBe(
				native ? `${safeTop}px` : "0px",
			);
		});
	});
}
