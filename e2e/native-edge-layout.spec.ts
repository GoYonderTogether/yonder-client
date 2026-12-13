import { expect, type Page, test } from "@playwright/test";
import { bot, conversation, isolateChat, message } from "./chat-fixture.ts";

test.use({
	viewport: { width: 390, height: 844 },
	isMobile: true,
	hasTouch: true,
	userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)",
	reducedMotion: "reduce",
});

async function simulateNativeInsets(page: Page) {
	await page.addInitScript(() => {
		const observer = new MutationObserver(() => {
			const root = document.documentElement;
			if (!root) return;
			root.dataset.nativeMobile = "true";
			root.style.setProperty("--native-safe-area-inset-top", "59px");
			root.style.setProperty("--native-safe-area-inset-bottom", "34px");
			observer.disconnect();
		});
		observer.observe(document, { childList: true, subtree: true });
	});
}

/** A second own Bot's chat: an ordinary Bot conversation, distinct from the main Bot's tab. */
async function secondaryBot(page: Page, dark = false) {
	await isolateChat(page, { dark });
	const other = {
		...conversation,
		id: "willow-chat",
		isPrimary: false,
		pinned: false,
		title: null,
		members: [
			...conversation.members,
			{ memberId: "willow-contact", kind: "bot", handle: "willow", displayName: "Willow", avatarUrl: null },
		],
	};
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, other] } }));
	await page.route("**/v1/contacts", (route) =>
		route.fulfill({
			json: {
				items: [
					{
						...conversation.members[1],
						id: "willow-contact",
						memberId: undefined,
						kind: "bot",
						handle: "willow",
						displayName: "Willow",
						ownerId: conversation.members[0]?.memberId,
						isDefault: false,
					},
				],
			},
		}),
	);
	// Opening the page from /ai lets the conversation list resolve the other Bot before the deep link.
	await page.goto("/ai");
	await page.goto("/ai/willow-chat");
}

test("an ordinary own-Bot conversation keeps the floating conversation header and dock layout", async ({ page }) => {
	await secondaryBot(page);
	await expect(page.getByRole("textbox", { name: /和 界面验收 BOT 说/ })).toBeVisible();
	const frame = page.locator('[data-page-layer="detail"] [data-shell-frame]');
	// A Bot conversation is a floating header over the history, with the Bot status control on it.
	const header = frame.locator("[data-floating-frame-header]");
	await expect(header).toHaveCount(1);
	await expect(header).toHaveAttribute("data-conversation-header", "true");
	await expect(header.getByRole("button", { name: "Bot 状态", exact: true })).toBeVisible();
	await expect(page.locator("html")).not.toHaveAttribute("data-native-mobile");
	await expect(header).toHaveCSS("position", "absolute");
	// On a phone the dock floats above the composer, over the page.
	await expect(page.locator("[data-mobile-dock]")).toHaveCSS("position", "absolute");
	expect(await header.evaluate((element) => getComputedStyle(element, "::before").content)).toBe('""');
	// The history starts under the header, which reserves its own height as padding.
	const headerBox = await header.boundingBox();
	const scroll = frame.locator("[data-conversation-scroll]");
	const scrollPadding = await scroll.evaluate((element) => Number.parseFloat(getComputedStyle(element).paddingTop));
	if (!headerBox) throw new Error("Expected a measured conversation header");
	expect(scrollPadding).toBeCloseTo(headerBox.height, 0);
});

for (const native of [false, true]) {
	test(`simulated native Bot conversation keeps history below the opaque header on ${native ? "native" : "web"}`, async ({
		page,
	}, info) => {
		if (native) await simulateNativeInsets(page);
		const safeTop = native ? 59 : 0;
		await secondaryBot(page, native);
		const frame = page.locator('[data-page-layer="detail"] [data-shell-frame]');
		const header = frame.locator("[data-conversation-header]");
		const scroll = frame.locator("[data-conversation-scroll]");
		await expect(header.getByRole("button", { name: "Bot 状态", exact: true })).toBeVisible();
		await expect(scroll.getByRole("log")).toBeVisible();
		await expect(page.locator("html")).toHaveAttribute("data-theme", native ? "dark" : "light");
		// Native chrome is opaque; web keeps the frosted fade with the same reserved space.
		await expect(header).toHaveCSS("position", "absolute");
		await expect(page.locator("[data-mobile-dock]")).toHaveCSS("position", "absolute");
		const before = await header.evaluate((element) => {
			const style = getComputedStyle(element, "::before");
			return { content: style.content, backdrop: style.backdropFilter, bg: style.backgroundColor };
		});
		expect(before.content).toBe('""');
		if (native) expect(before.bg).toBe("rgb(22, 22, 26)");
		else expect(before.backdrop).toContain("blur(");
		await scroll.evaluate((element) => {
			element.scrollTop = element.scrollHeight / 2;
		});
		await page.screenshot({
			path: info.outputPath(`bot-${native ? "native" : "web"}-scrolled.png`),
			animations: "disabled",
		});
		const [headerBox, scrollBox] = await Promise.all([header.boundingBox(), scroll.boundingBox()]);
		if (!headerBox || !scrollBox) throw new Error("Expected an ordinary header and message scroller");
		expect(scrollBox.y).toBeCloseTo(headerBox.y, 0);
		expect(scrollBox.y).toBeLessThanOrEqual(headerBox.y + 1);
		expect(await scroll.evaluate((element) => Number.parseFloat(getComputedStyle(element).paddingTop))).toBeCloseTo(
			headerBox.height,
			0,
		);
		// The header's frosted top stops at the header's own bottom edge, never over the messages.
		const fadeHeight = await header.evaluate(
			(element) => Number.parseFloat(getComputedStyle(element, "::before").height) || 0,
		);
		expect(headerBox.height).toBeGreaterThanOrEqual(safeTop);
		expect(fadeHeight).toBeLessThanOrEqual(headerBox.height + 0.5);
	});
}

const preview = [
	"请把今天的会议待办整理成一份简短的清单。",
	"我会先核对讨论中的决定和时间，再按负责人归类。",
	"也请注明哪些内容已经确认，哪些还需要跟进。",
	"收到。上线前确认移动端的导航和滚动体验，发布说明等复核后更新。",
	"发布前先把图和验证记录放到同一份评审里。",
	"我会在清单里附上评审位置。",
];

for (const native of [false, true]) {
	test(`primary Bot keeps the edge fade and local controls compact on ${native ? "simulated native" : "mobile web"}`, async ({
		page,
	}, info) => {
		// The native runtime is covered separately on each platform. This fixture exercises the shared layout.
		const safeTop = native ? 59 : 0;
		if (native) await simulateNativeInsets(page);
		const items = Array.from({ length: 32 }, (_, index) =>
			message(
				`message-${String(index).padStart(2, "0")}`,
				preview[index] ?? `后续进展 ${index}。具体事项和负责人已补入记录。`,
				index % 2 === 0,
				index === 31,
			),
		);
		await isolateChat(page, {
			dark: native,
			items,
		});
		await page.goto("/ai");
		const frame = page.locator('[data-page-layer="detail"] [data-shell-frame]');
		const header = frame.locator("[data-floating-frame-header]");
		const scroll = frame.locator("[data-frame-scroll]");
		await expect(frame.locator("[data-shell-topbar]")).toHaveCount(0);
		await expect(page.locator("html")).toHaveAttribute("data-theme", native ? "dark" : "light");
		await expect(header).toHaveCSS("position", "absolute");
		// The phone dock floats over the page whether or not the native runtime is simulated.
		await expect(page.locator("[data-mobile-dock]")).toHaveCSS("position", "absolute");
		// The avatar opens status and the corner button opens conversation actions.
		const avatarButton = header.getByRole("button", { name: "对话操作", exact: true });
		const avatar = header.locator("[data-chat-agent-avatar]");
		await expect(avatar).toHaveAttribute("title", bot.displayName);
		const name = header.locator("[data-chat-agent-task]");
		const caption = name.getByText("正在输入");
		await expect(avatarButton).toBeVisible();
		// The main Bot's tab root has the phone sidebar, not the account avatar.
		const menu = header.getByRole("button", { name: "菜单", exact: true });
		await expect(menu).toBeVisible();
		await expect(header.getByRole("button", { name: "我", exact: true })).toHaveCount(0);
		await expect(caption).toHaveCSS("white-space", "nowrap");
		await expect(name).toHaveCSS("padding-block", "2.2px");
		const [headerBox, avatarBox, avatarButtonBox, captionBox] = await Promise.all([
			header.boundingBox(),
			avatar.boundingBox(),
			avatarButton.boundingBox(),
			caption.boundingBox(),
		]);
		if (!headerBox || !avatarBox || !avatarButtonBox || !captionBox)
			throw new Error("Expected a measured header and its controls");
		expect(headerBox.height).toBeLessThan(safeTop + 104);
		expect(avatarBox.y - headerBox.y).toBeCloseTo(native ? safeTop : 4, 0);
		// The local control keeps its own size; it is not stretched by the identity beside it.
		expect(avatarButtonBox.width).toBeCloseTo(avatarButtonBox.height, 0);
		// Each floating control owns exactly one glass surface. Keep the image itself sharp.
		const rim = await name.evaluate((element) => getComputedStyle(element).boxShadow);
		expect(rim).not.toBe("none");
		for (const control of [menu, avatar, name, avatarButton]) {
			await expect(control).toHaveCSS("border-radius", "9999px");
			await expect(control).toHaveCSS("backdrop-filter", /blur\(/);
			await expect(control).toHaveCSS("box-shadow", rim);
			await control.tap({ trial: true });
		}
		await expect(avatar.locator("[data-avatar-fallback]")).toHaveCSS("backdrop-filter", "none");
		await expect(avatar.locator("[data-avatar-fallback]")).toHaveCSS("border-radius", "9999px");
		await expect
			.poll(() => scroll.evaluate((element) => Number.parseFloat(getComputedStyle(element).paddingTop)))
			.toBeCloseTo(headerBox.height, 0);
		const blur = await header.evaluate((element) => {
			const style = getComputedStyle(element, "::before");
			return {
				blur: style.backdropFilter,
				mask: style.maskImage,
				height: Number.parseFloat(style.height),
				width: Number.parseFloat(style.width),
				pointerEvents: style.pointerEvents,
			};
		});
		expect(blur.blur).toContain("blur(");
		expect(blur.mask).toContain("linear-gradient");
		expect(blur.height).toBeGreaterThan(0);
		expect(headerBox.y + blur.height).toBeCloseTo(avatarBox.y, 0);
		expect(blur.width).toBeCloseTo(headerBox.width, 0);
		expect(blur.pointerEvents).toBe("none");
		const first = scroll.locator(".message-bubble").first();
		await expect(first).toBeAttached();
		await scroll.evaluate((element) => {
			element.scrollTop = 0;
		});
		const [firstBox, firstHistoryBox] = await Promise.all([
			first.boundingBox(),
			scroll.getByRole("log").locator(":scope > :first-child").boundingBox(),
		]);
		if (!firstBox || !firstHistoryBox) throw new Error("Expected the first message and history row");
		const gap = firstHistoryBox.y - captionBox.y - captionBox.height;
		expect(gap).toBeGreaterThanOrEqual(0);
		expect(gap).toBeLessThanOrEqual(12);
		const shot = native ? "native-simulated" : "mobile-web";
		await page.screenshot({ path: info.outputPath(`${shot}-start.png`), animations: "disabled" });
		await scroll.evaluate(
			(element, offset) => {
				element.dispatchEvent(new WheelEvent("wheel"));
				element.scrollTop = offset;
			},
			firstBox.y - avatarBox.y + 8,
		);
		const under = await first.evaluate((element) => {
			const box = element.getBoundingClientRect();
			return {
				top: box.top,
				bottom: box.bottom,
				// Sample between the centered avatar and the new trailing settings control.
				hit: element.contains(document.elementFromPoint(box.right - 56, box.top + 10)),
			};
		});
		expect(under.top).toBeLessThan(headerBox.y + blur.height);
		expect(under.bottom).toBeGreaterThan(avatarBox.y);
		expect(under.hit).toBe(true);
		const jump = page.getByRole("button", { name: "跳至最新", exact: true });
		await expect(jump).toBeVisible();
		await expect(jump).toHaveCSS("border-radius", "9999px");
		// The one control that floats over history is a round raised surface, not a bare icon.
		expect(await jump.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
		expect(await jump.evaluate((el) => getComputedStyle(el).boxShadow)).toContain("rgba(");
		await page.screenshot({ path: info.outputPath(`${shot}-scrolled.png`), animations: "disabled" });
		// The controls are hit targets over the history; scrolling back to the end retires the jump control.
		await avatarButton.click({ trial: true });
		await scroll.evaluate((element) => {
			element.scrollTop = element.scrollHeight;
		});
		await expect(jump).toHaveCount(0);
		const last = scroll.getByText(items.at(-1)?.body ?? "", { exact: true });
		if (native) {
			// Native chrome reserves the floating dock: the last message ends above it.
			const lastBox = await last.boundingBox();
			const dockBox = await page.locator("[data-mobile-dock]").boundingBox();
			expect(lastBox && dockBox && lastBox.y + lastBox.height <= dockBox.y).toBe(true);
		} else {
			// Mobile web floats the glass dock (iOS 26) and does not reserve that height for history;
			// the reader can scroll the last message clear of it.
			const lastBox = await last.boundingBox();
			const dockBox = await page.locator("[data-mobile-dock]").boundingBox();
			expect(lastBox && dockBox).toBeTruthy();
			await scroll.evaluate((element) => {
				element.scrollTop = element.scrollHeight;
			});
			const raised = await last.boundingBox();
			expect(raised && lastBox && raised.y <= lastBox.y).toBe(true);
		}
		if (!native) {
			await page.setViewportSize({ width: 320, height: 568 });
			await expect(avatarButton).toBeInViewport();
			await expect(name).toBeInViewport();
			await expect(name).toHaveCSS("border-radius", "9999px");
			await page.screenshot({ path: info.outputPath("mobile-web-narrow.png"), animations: "disabled" });
			return;
		}
		await page.setViewportSize({ width: 844, height: 390 });
		// A phone keeps its navigation tree and dock when rotated.
		await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "mobile");
		const landscapeComposer = page.locator("[data-mobile-dock]");
		await expect(landscapeComposer).toBeVisible();
		await expect(landscapeComposer.getByRole("textbox")).toBeVisible();
		await expect(menu).toBeInViewport();
		await expect(avatarButton).toBeInViewport();
		await expect(page.locator('[data-page-layer="detail"]')).toHaveCSS("padding-top", "0px");
		await expect(page.locator('[data-page-layer="detail"] > main')).toHaveCSS("border-top-left-radius", "0px");
		expect((await scroll.boundingBox())?.x).toBe(0);
		await scroll.evaluate((element) => {
			element.scrollTop = element.scrollHeight;
		});
		const landscapeLast = await last.boundingBox();
		const landscapeDock = await landscapeComposer.boundingBox();
		expect(landscapeLast && landscapeDock && landscapeLast.y + landscapeLast.height <= landscapeDock.y).toBe(true);
	});
}
