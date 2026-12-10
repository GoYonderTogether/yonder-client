import { expect, test } from "@playwright/test";
import { isolateChat, message } from "./chat-fixture.ts";

/**
 * The app's one selection policy (packages/ui/tokens/src/selection.css): chrome never selects text,
 * never raises an iOS callout or saves an image on long press; content still selects like normal text.
 * The bubble whose long press opens the message menu opts out of native text selection on touch so
 * the OS menu cannot fight the app menu.
 */
test.use({ screenshot: "off", trace: "off" });

test("chrome is not selectable and content is", async ({ page }) => {
	await isolateChat(page, {
		items: [message("policy-01", "自己发的一句。", true), message("policy-02", "这段 Bot 回复应该可以被选中复制。")],
	});
	await page.goto("/messages/chat-route-check");
	const bubble = page.locator('[data-message-id="policy-02"] .message-bubble');
	await expect(bubble).toBeVisible();

	const facts = await page.evaluate(() => {
		const read = (el: Element | null) => {
			if (!el) return null;
			const style = getComputedStyle(el);
			return {
				select: style.webkitUserSelect || style.userSelect,
				drag: style.webkitUserDrag,
				callout: style.webkitTouchCallout,
			};
		};
		const last = (selector: string) => {
			const all = [...document.querySelectorAll(selector)];
			return all.at(-1) ?? null;
		};
		return {
			avatarButton: read(
				document.querySelector("[data-chat-agent-identity]") ?? document.querySelector("[data-message-avatar-button]"),
			),
			avatarImageOrFace: read(document.querySelector("[data-chat-agent-avatar] img, [data-chat-agent-avatar] svg")),
			menu: (() => {
				const demo = document.createElement("div");
				demo.setAttribute("role", "menu");
				demo.innerHTML = '<button type="button" role="menuitem"><span>复制</span></button>';
				document.body.appendChild(demo);
				const row = read(demo.querySelector('[role="menuitem"]'));
				const text = read(demo.querySelector("span"));
				demo.remove();
				return { row, text };
			})(),
			messageBody: read(last(".message-content")),
			selectable: (() => {
				const demo = document.createElement("span");
				demo.setAttribute("data-selectable", "");
				demo.textContent = "YDR-4821";
				document.body.appendChild(demo);
				const it = read(demo);
				demo.remove();
				return it;
			})(),
		};
	});

	// Chromium does not expose `-webkit-touch-callout` to getComputedStyle, so the callout half is
	// asserted on the shipped rule text below; both engines gate selection here.
	expect(facts.avatarButton?.select).toBe("none");
	expect(facts.avatarImageOrFace?.select).toBe("none");
	expect(facts.avatarImageOrFace?.drag).toBe("none");
	expect(facts.menu.row?.select).toBe("none");
	expect(facts.menu.text?.select).toBe("none");
	expect(facts.messageBody?.select).not.toBe("none");
	expect(facts.selectable?.select).toBe("text");

	// Dragging across the avatar name selects nothing; dragging across the body selects the text.
	const name = page.locator("[data-chat-agent-name], [data-message-avatar-button]").first();
	const nameBox = await name.boundingBox();
	if (nameBox && nameBox.width > 10) {
		await page.mouse.move(nameBox.x + 2, nameBox.y + nameBox.height / 2);
		await page.mouse.down();
		await page.mouse.move(nameBox.x + nameBox.width - 2, nameBox.y + nameBox.height / 2, { steps: 8 });
		await page.mouse.up();
		expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toBe("");
	}
	const content = page.locator('[data-message-id="policy-02"] .message-content');
	const contentBox = await content.boundingBox();
	if (!contentBox) throw new Error("no message content box");
	await page.mouse.click(contentBox.x + contentBox.width / 2, contentBox.y + contentBox.height / 2, { clickCount: 3 });
	expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toContain("Bot 回复");
	await page.evaluate(() => getSelection()?.removeAllRanges());

	// The iOS callout is not exposed to getComputedStyle, so the shipped rules are read from the
	// stylesheet text: the links the page loads plus any inline sheet.
	const shipped = await page.evaluate(async () => {
		let text = "";
		const walk = (rules: CSSRuleList) => {
			for (const rule of [...rules]) {
				const nested = (rule as CSSGroupingRule).cssRules;
				if (nested?.length) walk(nested);
				text += `${rule.cssText}\n`;
			}
		};
		for (const sheet of document.styleSheets) {
			try {
				walk(sheet.cssRules);
			} catch {
				// A cross-origin sheet cannot be read; fetch it instead.
			}
		}
		const hrefs = [...document.querySelectorAll('link[rel="stylesheet"]')].map(
			(link) => (link as HTMLLinkElement).href,
		);
		for (const href of hrefs) {
			try {
				text += await (await fetch(href)).text();
			} catch {
				// A sheet that cannot be fetched is skipped.
			}
		}
		const at = text.indexOf("[role=menuitemradio]");
		const blockEnd = at < 0 ? -1 : text.indexOf("}", at);
		return {
			imgNoDrag: /-webkit-user-drag:none/.test(text),
			selectableRule: /\[data-selectable\]\)?\{[^}]*-webkit-user-select:text/.test(text),
			chromeListNamesMenuRows: at >= 0,
			chromeCalloutOff: at >= 0 && blockEnd > at && text.slice(at, blockEnd).includes("-webkit-touch-callout:none"),
		};
	});
	expect(shipped).toEqual({
		imgNoDrag: true,
		selectableRule: true,
		chromeListNamesMenuRows: true,
		chromeCalloutOff: true,
	});

	// The real menu swallows the browser's context menu.
	await bubble.click({ button: "right" });
	await expect(page.getByRole("menu")).toBeVisible();
	const prevented = await page.evaluate(() => {
		const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
		document.querySelector('[role="menu"]')?.dispatchEvent(event);
		return event.defaultPrevented;
	});
	expect(prevented).toBe(true);
});
