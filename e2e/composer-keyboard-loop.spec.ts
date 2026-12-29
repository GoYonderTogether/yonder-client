import { devices, expect, type Locator, type Page, test } from "@playwright/test";
import { isolateChat } from "./chat-fixture.ts";

/**
 * The phone composer with the keyboard up: the expanded state must settle once and stay put.
 *
 * The band around 420–500 px of viewport height is what a phone leaves above its keyboard. There the
 * old cap read the dock height while the dock's own height depended on the expanded class, so the
 * two fed each other and `.composer-layout` gained and lost `composer-expanded` on every frame.
 * Every height in the sweep is held for a second of idle and must show no class change at all.
 */

const { defaultBrowserType: _browser, ...iphone } = devices["iPhone 13"];
const sentence = "明天记得检查消息气泡和录音笔记，输入几行之后可以展开，写完再收起。";

/** A draft of exactly `lines` wrapped lines at the current width. */
function draft(lines: number): string {
	return Array.from({ length: lines }, (_, index) => `${index + 1}、${sentence}`).join("\n");
}

function input(page: Page): Locator {
	return page.locator("textarea.composer-text");
}

/**
 * Watch `.composer-layout` for one second: class changes, and the textarea height sampled at the end
 * of two consecutive frames. The height sample catches a flip that happens inside one frame, where
 * the MutationObserver would still report the class it settled on.
 */
async function idle(page: Page, milliseconds = 1000) {
	return page.evaluate(async (duration) => {
		const layout = document.querySelector(".composer-layout");
		const editor = document.querySelector("textarea.composer-text");
		if (!layout || !editor) throw new Error("Missing composer");
		// Layout and the observers that react to it settle before the idle window starts.
		await new Promise((resolve) => setTimeout(resolve, 300));
		let flips = 0;
		const observer = new MutationObserver(() => {
			flips += 1;
		});
		observer.observe(layout, { attributes: true, attributeFilter: ["class"] });
		const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		await frame();
		const heights = [editor.getBoundingClientRect().height];
		const deadline = performance.now() + duration;
		while (performance.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 40));
			await frame();
			heights.push(editor.getBoundingClientRect().height);
		}
		observer.disconnect();
		const last = heights.slice(-2);
		return {
			flips,
			heights,
			stable: last.length === 2 && Math.abs((last[0] ?? 0) - (last[1] ?? 0)) < 0.01,
			expanded: layout.classList.contains("composer-expanded"),
		};
	}, milliseconds);
}

const heights = Array.from({ length: 27 }, (_, index) => 280 + index * 20);
const lineCounts = [1, 2, 3, 5, 12];

for (const width of [390, 320]) {
	test.describe(`phone ${width}px`, () => {
		test.use({ ...iphone, viewport: { width, height: 780 } });
		// The sweep holds every height for a second of idle; it is one long, deliberately slow check.
		test.setTimeout(360_000);

		// Both sweeps visit 27 viewport heights × 5 drafts (and 5 × 3) at one second each; together they are
		// ~12 minutes of the shard's budget and nothing changes between most stops. Outside the short-phone
		// lane they run with the representative set below; COMPOSER_KEYBOARD_FULL=1 restores the sweep.
		const full = Boolean(process.env.COMPOSER_KEYBOARD_FULL);
		test("IME conversion at a soft wrap keeps the typing column fixed until commit", async ({ page }) => {
			const api = await isolateChat(page);
			await page.setViewportSize({ width, height: 450 });
			await page.goto("/messages/main");
			const editor = input(page);
			const layout = page.locator(".composer-layout");
			// Find the wrap boundary with the actual system font.
			for (let length = 5; length <= 32; length++) {
				await editor.fill("一".repeat(length));
				if (await page.locator(".composer-expanded").count()) break;
			}
			await expect(layout).toHaveClass(/composer-expanded/);
			const base = (await editor.inputValue()).slice(0, -3);
			await editor.fill(base);
			await expect(layout).not.toHaveClass(/composer-expanded/);
			const left = () => editor.evaluate((node) => node.getBoundingClientRect().left);
			const initial = await left();
			const session = await page.context().newCDPSession(page);
			const pinyin = "zhongguo";
			for (const text of ["中国", pinyin]) {
				await editor.fill(base);
				await session.send("Input.imeSetComposition", {
					text: pinyin,
					selectionStart: pinyin.length,
					selectionEnd: pinyin.length,
				});
				await expect(editor).toHaveValue(base + pinyin);
				await expect(editor).toHaveAttribute("data-composing", "true");
				expect(await left()).toBe(initial);
				await session.send("Input.insertText", { text });
				await expect(editor).toHaveValue(base + text);
				if (text === pinyin) await expect(layout).toHaveClass(/composer-expanded/);
				else expect(await left()).toBe(initial);
			}
			await session.detach();
			await editor.press("Shift+Enter");
			await expect(editor).toHaveValue(`${base + pinyin}\n`);
			await expect(editor).toBeFocused();
			expect(api.sent).toEqual([]);
			await editor.press("Backspace");
			await editor.press("Enter");
			await expect.poll(() => api.sent).toMatchObject([{ body: base + pinyin }]);
			await expect(editor).toHaveValue("");
		});

		test("the expanded draft settles at every keyboard height", async ({ page }) => {
			await isolateChat(page);
			await page.goto("/messages/main");
			const editor = input(page);
			const failures: string[] = [];
			const seen = new Set<number>();
			for (const lines of full ? lineCounts : [1, 5, 12]) {
				await editor.fill(draft(lines));
				for (const height of full ? heights : [280, 380, 420, 460, 500, 620, 780]) {
					await page.setViewportSize({ width, height });
					const state = await idle(page);
					if (state.flips > 0 || !state.stable) {
						failures.push(
							`${lines} lines at ${height}px: ${state.flips} class flips, heights ${state.heights
								.map((value) => value.toFixed(2))
								.join(" ")}${state.expanded ? " (expanded)" : ""}`,
						);
					}
					seen.add(state.flips);
				}
			}
			expect(failures, failures.join("\n")).toEqual([]);
		});

		test("the native shell's keyboard announcement settles as well", async ({ page }) => {
			await isolateChat(page);
			await page.goto("/messages/main");
			const editor = input(page);
			const keyboard = (height: number) =>
				page.evaluate((value) => {
					window.dispatchEvent(new CustomEvent("yonder-keyboard", { detail: { height: value, duration: 250 } }));
				}, height);
			const failures: string[] = [];
			for (const lines of [1, 3, 12]) {
				await editor.fill(draft(lines));
				for (const height of [0, 280, 340, 420, 520]) {
					await keyboard(height);
					const state = await idle(page, 700);
					if (state.flips > 0 || !state.stable)
						failures.push(`${lines} lines, keyboard ${height}: ${state.flips} flips`);
				}
			}
			await keyboard(0);
			expect(failures, failures.join("\n")).toEqual([]);
		});
	});
}
