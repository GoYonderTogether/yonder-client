import { expect, test } from "@playwright/test";
import type { Conversation, ConversationMember, Run } from "@yonder/protocol";
import { bot as accountBot, conversation, isolateChat, message, openBotStatus, person } from "./chat-fixture.ts";
import { expectBotBubble, expectHeaderFade } from "./fixtures/surface.ts";

// The isolated chat fixture owns /v1 routes, including in WebKit.
test.use({ serviceWorkers: "block" });

const [self, botMember] = conversation.members as [ConversationMember, ConversationMember];
const bot = { ...botMember, displayName: "Yonder 助理" };
const friend = { ...self, memberId: "lin", handle: "lin", displayName: "林知夏" };
const teammate = { ...self, memberId: "zhou", handle: "zhou", displayName: "周予安" };
const chats = {
	person: { ...conversation, id: "person-chat", members: [self, friend], isPrimary: false },
	group: {
		...conversation,
		id: "group-chat",
		kind: "group",
		title: "产品小组",
		members: [self, friend, teammate, bot],
		ownerId: self.memberId,
		isPrimary: false,
	},
	agent: { ...conversation, id: "agent-chat", members: [self, bot] },
} satisfies Record<string, Conversation>;

function from(chat: Conversation, sender: ConversationMember, n: number, body: string | null) {
	return {
		...message(`message-0${n}`, body),
		conversationId: chat.id,
		senderId: sender.memberId,
		senderKind: sender.kind,
	};
}

const reply = from(chats.agent, bot, 2, "好，我先核对会上确认的事项，再把各项待办和负责人列出来。");
const run: Run = {
	id: "review-run",
	conversationId: chats.agent.id,
	messageId: reply.id,
	userMessageId: "message-01",
	status: "queued",
};
const items = {
	person: [
		from(chats.person, friend, 1, "明天下午想看一下发布页，你有空一起走一遍吗？"),
		from(chats.person, self, 2, "可以，三点见。我会先把手机端也跑一遍。"),
		from(chats.person, friend, 3, "好，我提前把这次要看的几处整理出来。"),
	],
	group: [
		from(chats.group, friend, 1, "明天的评审还是下午三点，先看新版会话页。"),
		from(chats.group, teammate, 2, "我会带上桌面和手机的对照图。"),
		from(chats.group, self, 3, "群资料和选人流程也一起过一下。"),
		from(chats.group, bot, 4, "我会在会后按讨论主题整理要点。"),
	],
	agent: [from(chats.agent, self, 1, "明天评审前，帮我把会议纪要里的待办归整一下。"), reply],
};

for (const viewport of ["desktop", "phone"] as const) {
	test.describe(viewport, () => {
		const phone = viewport === "phone";
		test.use(
			phone
				? {
						viewport: { width: 390, height: 844 },
						userAgent:
							"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
						isMobile: true,
						hasTouch: true,
						reducedMotion: "reduce",
					}
				: { viewport: { width: 1440, height: 900 } },
		);
		test("the corner controls stay aligned and keep focus through a press", async ({ page }) => {
			await page.emulateMedia({ reducedMotion: "no-preference" });
			await isolateChat(page);
			await page.goto("/ai");
			const header = page.locator("[data-floating-frame-header]");
			const avatar = await header.locator("[data-chat-agent-avatar]").boundingBox();
			if (!avatar) throw new Error("Expected the Bot avatar");
			const buttons = header.locator("[data-floating-frame-controls] button");
			await expect(buttons).toHaveCount(phone ? 2 : 1);
			const diameters: number[] = [];
			for (const button of await buttons.all()) {
				const box = await button.boundingBox();
				const icon = await button.locator("svg").boundingBox();
				if (!box || !icon) throw new Error("Missing corner control");
				diameters.push(box.width);
				expect(box.height).toBeCloseTo(box.width, 1);
				expect(box.y + box.height / 2).toBeCloseTo(avatar.y + avatar.height / 2, 0);
				expect(icon.width).toBeCloseTo(box.width / 2, 0);
				await expect
					.poll(() =>
						button.evaluate((node) => {
							const box = node.getBoundingClientRect();
							const x = box.x + box.width / 2,
								y = box.y + box.height / 2;
							// Touch extends to 44px. A mouse must hit the visible icon button, not its neighbours' space.
							const radius = matchMedia("(pointer: coarse)").matches ? 22 : box.width / 2;
							const hit = (dx: number, dy: number) => node.contains(document.elementFromPoint(x + dx, y + dy));
							return (
								[
									[1, 0],
									[-1, 0],
									[0, 1],
									[0, -1],
								] as const
							).every(
								([dx, dy]) => hit(dx * (radius - 1), dy * (radius - 1)) && !hit(dx * (radius + 1), dy * (radius + 1)),
							);
						}),
					)
					.toBe(true);
				await button.focus();
				await page.keyboard.down("Space");
				await expect.poll(async () => (await button.boundingBox())?.width).toBeLessThan(box.width);
				await page.keyboard.up("Space");
				const dialog = page.getByRole("dialog").or(page.getByRole("menu"));
				await expect(dialog.first()).toBeVisible();
				await page.keyboard.press("Escape");
				await expect(dialog).toHaveCount(0);
				await expect(button).toBeFocused();
				await expect.poll(() => button.boundingBox()).toEqual(box);
			}
			if (phone) expect(diameters[0]).toBe(diameters[1]);
		});
		test("owned secondary Bot preserves settings and shares the Bot header", async ({ page }, info) => {
			const secondaryBot = { ...bot, memberId: "secondary-bot", handle: "secondarybot" };
			const secondary = {
				...chats.agent,
				id: "secondary-chat",
				isPrimary: false,
				members: [self, secondaryBot],
			};
			await isolateChat(page, {
				items: [
					from(secondary, self, 1, "明天评审前，帮我把会议纪要里的待办归整一下。"),
					from(secondary, secondaryBot, 2, reply.body),
				],
			});
			await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, secondary] } }));
			await page.route("**/v1/contacts", (route) =>
				route.fulfill({
					json: {
						items: [
							{
								...accountBot,
								id: secondaryBot.memberId,
								handle: secondaryBot.handle,
								displayName: secondaryBot.displayName,
								isDefault: false,
							},
						],
					},
				}),
			);
			const routeData = ["/v1/conversations", "/v1/contacts"].map((path) =>
				page.waitForResponse((response) => new URL(response.url()).pathname === path && response.ok()),
			);
			await page.goto(`/messages/${secondary.id}`);
			await Promise.all(routeData);
			const detail = page.locator('[data-page-layer="detail"]');
			const header = detail.locator("[data-frame-header]");
			await expect(header.locator("[data-chat-agent-avatar] [data-avatar-fallback]")).toBeVisible();
			await expectBotBubble(header.locator("[data-chat-agent-avatar]"));
			await expect(header.locator("[data-chat-agent-name] [data-bot-display-name]")).toHaveText(bot.displayName);
			const more = header.getByRole("button", { name: "Bot 状态", exact: true });
			await expect(more).toBeInViewport();
			await expect(header).toHaveAttribute("data-floating-frame-header");
			for (const control of [header.locator("[data-chat-agent-avatar]"), header.locator("[data-chat-agent-name]")]) {
				await expect(control).toHaveCSS("border-radius", "9999px");
			}
			await expect(header.locator("[data-chat-agent-name]")).toHaveCSS("box-shadow", /rgba?\(/);
			// Even without a safe inset the controls keep their own top gap.
			await expectHeaderFade(header);
			const veil = await header.evaluate((element) => {
				const probe = document.createElement("div");
				probe.style.height = "var(--spacing-1)";
				document.body.append(probe);
				const expected = probe.getBoundingClientRect().height;
				probe.remove();
				return {
					height: Number.parseFloat(getComputedStyle(element).paddingTop),
					expected,
				};
			});
			expect(veil.height).toBeCloseTo(veil.expected, 1);
			if (phone) {
				// Another own Bot's chat is a root of the AI tab on a phone, so its top-left control is
				// the settings shortcut rather than a back button (use-phone-tabs.ts).
				await expect(header.getByRole("button", { name: "设置", exact: true })).toBeInViewport();
				await expect(header.getByRole("button", { name: "我", exact: true })).toHaveCount(0);
			} else {
				await expect(header.getByRole("button", { name: "Bot 设置", exact: true })).toHaveCount(0);
			}
			await expect(detail.getByRole("log")).toBeVisible();
			await page.screenshot({ path: info.outputPath(`${viewport}-secondary-bot.png`), animations: "disabled" });
			const statusPanel = page.getByRole("dialog", { name: "Bot 状态", exact: true });
			const ownProfile = statusPanel.getByRole("button", { name: "基本资料", exact: true });
			const secondaryName = ownProfile.getByText(secondaryBot.displayName, { exact: true });
			const mainName = ownProfile.getByText(accountBot.displayName, { exact: true });
			const avatar = header.locator("[data-chat-agent-avatar]");
			const name = header.locator("[data-chat-agent-name]");
			const identityPanel = phone
				? page.getByRole("dialog", { name: "基本资料", exact: true })
				: page.locator("[data-detail-pane]");
			for (const identity of [avatar, name]) {
				if (phone) await identity.tap();
				else await identity.click();
				await expect(secondaryName).toBeVisible();
				if (phone) {
					await expect(statusPanel).toHaveAttribute("aria-modal", "true");
					expect(await statusPanel.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() });
					await statusPanel.getByRole("button", { name: "关闭", exact: true }).tap();
				} else await page.keyboard.press("Escape");
				await expect(statusPanel).toHaveCount(0);
				await expect(more).toBeFocused();
			}
			await expect(header.getByRole("button", { name: "对话操作" })).toHaveCount(1);
			const identityMenu = page.getByRole("menu");
			await expect(more).toHaveAttribute("aria-haspopup", "dialog");
			if (phone) {
				const box = await avatar.boundingBox();
				if (!box) throw new Error("Expected a visible Bot avatar");
				const session = await page.context().newCDPSession(page);
				await session.send("Input.dispatchTouchEvent", {
					type: "touchStart",
					touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
				});
				try {
					await page.waitForTimeout(500); // Hold past the Bot context-menu gesture threshold.
				} finally {
					await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
					await session.detach();
				}
			} else {
				await avatar.click({ button: "right" });
			}
			await expect(identityMenu).toHaveCount(0);
			await expect(identityPanel.getByRole("button", { name: "基本资料", exact: true })).toHaveCount(0);
			if (!phone) {
				await openBotStatus(page);
				await expect(secondaryName).toBeVisible();
				// Status opens directly on recent work.
				await expect(statusPanel.getByRole("heading", { name: "近期动态", exact: true })).toBeVisible();
				// The Bot picker lives in personal settings.
				const switchBot = async (name: string) => {
					await page.getByRole("button", { name: "设置", exact: true }).click();
					await page.getByRole("button", { name: "我的 Bot", exact: true }).click();
					await page.getByRole("button", { name: new RegExp(`^打开与 ${name}`) }).click();
				};
				await page.route("**/v1/bots/*/soul", (route) => route.fulfill({ json: { content: "简短回答" } }));
				const role = identityPanel.getByRole("textbox", { name: "我的偏好" });
				const row = statusPanel.getByRole("button", { name: "角色设定", exact: true });
				const back = identityPanel.getByRole("button", { name: "返回", exact: true });
				const preferences = statusPanel.getByRole("radio", { name: "设定" });
				await preferences.click();
				await row.click();
				await expect(role).toHaveValue("简短回答");
				await role.fill("副 Bot 的草稿");
				await identityPanel.getByRole("button", { name: "收起详情", exact: true }).click();
				await page.getByRole("button", { name: "展开详情", exact: true }).click();
				await expect(role).toHaveValue("副 Bot 的草稿");
				await back.click();
				const discard = page.getByRole("dialog", { name: "放弃更改", exact: true });
				await discard.getByRole("button", { name: "放弃更改" }).click();
				await expect(statusPanel).toBeVisible();
				await switchBot(accountBot.displayName);
				await expect(page).toHaveURL(/\/ai$/);
				await openBotStatus(page);
				await expect(mainName).toBeVisible();
				await preferences.click();
				await row.click();
				await expect(role).toHaveValue("简短回答");
				await back.click();
				await expect(statusPanel).toHaveCount(1);
				await more.click();
				await expect(mainName).toHaveCount(0);
				await page.getByRole("button", { name: "Bot 状态", exact: true }).click();
				await expect(statusPanel).toBeVisible();
				await switchBot(secondaryBot.displayName);
				await expect(page).toHaveURL(/\/ai\/secondary-chat$/);
				await openBotStatus(page);
				await expect(secondaryName).toBeVisible();
				await preferences.click();
				await row.click();
				await expect(role).toHaveValue("简短回答");
				await page.reload();
				await expect(secondaryName).toHaveCount(0);
				await openBotStatus(page);
				await expect(secondaryName).toBeVisible();
				await expect(statusPanel).toHaveCount(1);
				await page.screenshot({ path: info.outputPath("desktop-secondary-bot-restored.png"), animations: "disabled" });
				await statusPanel.getByRole("radio", { name: "设定" }).click();
				await statusPanel.getByRole("button", { name: "基本资料", exact: true }).click();
				await expect(identityPanel.getByRole("region", { name: /^基本资料/ })).toBeVisible();
				await identityPanel.getByRole("button", { name: "收起详情", exact: true }).click();
				await switchBot(accountBot.displayName);
				await expect(mainName).toHaveCount(0);
				await openBotStatus(page);
				await expect(mainName).toBeVisible();
				return;
			}
			await openBotStatus(page);
			await expect(secondaryName).toBeVisible();
			await statusPanel.getByRole("radio", { name: "设定" }).click();
			await statusPanel.getByRole("button", { name: "基本资料", exact: true }).click();
			await expect(identityPanel.getByRole("textbox", { name: "名字", exact: true })).toHaveValue(
				secondaryBot.displayName,
			);
			await identityPanel.getByRole("button", { name: "返回", exact: true }).click();
			await expect(identityPanel).toHaveCount(0);
			await expect(statusPanel.getByRole("radio", { name: "设定" })).toBeChecked();
			await statusPanel.getByRole("button", { name: "关闭", exact: true }).click();
			await expect(statusPanel).toHaveCount(0);
			// Back from the phone's status page lands on the Bot's own chat, which keeps its own address.
			await expect(page).toHaveURL(/\/ai\/secondary-chat$/);
		});

		for (const mode of ["person", "group", "agent"] as const) {
			// a91a09a5c paused the People area: `/people` and `/contacts` redirect to `/ai`, the rail has
			// no People tab, and a person's or group's chat has no address any more — `/messages/:id`
			// resolves to the main Bot and `/ai/:id` is not found. Only the own-Bot chat is still a page.
			test(`${mode} heading and message identities`, async ({ page }, info) => {
				test.skip(mode !== "agent", "People and group chats are unreachable since a91a09a5c paused the People area");
				const chat = chats[mode];
				const api = await isolateChat(page, { items: items[mode] });
				await page.route("**/v1/me", (route) =>
					route.fulfill({
						json: {
							member: person,
							bot: { ...accountBot, displayName: bot.displayName, isDefault: true },
							settings: { locale: "zh-CN", theme: "light" },
						},
					}),
				);
				await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: Object.values(chats) } }));
				await page.goto(`/messages/${chat.id}`);
				const detail = page.locator('[data-page-layer="detail"]');
				const topbar = detail.locator("[data-shell-topbar]");
				const log = detail.getByRole("log");
				await expect(log).toBeVisible();
				await expect
					.poll(() => detail.evaluate((element) => new DOMMatrixReadOnly(getComputedStyle(element).transform).m41))
					.toBeCloseTo(0, 2);
				// The Bot identity is the status trigger in the floating header.
				// The regular shell top bar no longer opens a chat.
				await expect(topbar).toHaveCount(0);
				const header = detail.locator("[data-floating-frame-header]");
				const more = header.getByRole("button", { name: "Bot 状态", exact: true });
				// Keep the header free of a second avatar.
				await expect(header.getByRole("button", { name: "我", exact: true })).toHaveCount(0);
				await expect(more).toBeInViewport();
				// Settings are reachable directly from the phone header.
				if (phone) await expect(header.getByRole("button", { name: "设置", exact: true })).toBeInViewport();
				const heading = detail.getByRole("region", { name: bot.displayName, exact: true });
				await expect(topbar.locator("[data-chat-agent-title]")).toHaveCount(0);
				await expect(topbar.getByText(bot.displayName, { exact: true })).toHaveCount(0);
				const avatar = heading.locator("[data-avatar-fallback]");
				await expect(avatar).toBeVisible();
				await expect(heading.getByRole("button")).toHaveCount(1);
				// The Bot's own chat carries no per-message sender avatars or names.
				await expect(log.locator("[data-message-sender-avatar]")).toHaveCount(0);
				await expect(log.locator("[data-message-sender-name]")).toHaveCount(0);
				const status = heading.getByRole("status");
				await expect(heading.locator("[data-chat-agent-name]")).toHaveText(bot.displayName);
				await expect(more).toHaveAccessibleDescription(bot.displayName);
				await expect(status).toHaveCount(0);
				const [headerBox, avatarBox, logBox] = await Promise.all([
					header.boundingBox(),
					avatar.boundingBox(),
					log.boundingBox(),
				]);
				if (!headerBox || !avatarBox || !logBox) throw new Error("Expected a visible Agent identity");
				const center = headerBox.x + headerBox.width / 2;
				expect(avatarBox.x + avatarBox.width / 2).toBeCloseTo(center, 0);
				expect(avatarBox.y).toBeGreaterThanOrEqual(headerBox.y);
				expect(logBox.y).toBeGreaterThan(avatarBox.y + avatarBox.height);
				const original = await avatar.elementHandle();
				const unchanged = async () => {
					expect(await avatar.evaluate((node, initial) => node === initial, original)).toBe(true);
					expect(await avatar.boundingBox()).toEqual(avatarBox);
					expect((await header.boundingBox())?.height).toBeCloseTo(headerBox.height, 0);
					expect((await log.boundingBox())?.y).toBeCloseTo(logBox.y, 0);
				};
				await page.screenshot({ path: info.outputPath(`${viewport}-agent-idle.png`), animations: "disabled" });
				api.update({ ...reply, streaming: true, version: 2, run: { ...run, status: "running" } });
				await expect(status).toHaveText("正在输入");
				await expect(heading.locator("[data-chat-agent-name]")).toHaveCount(0);
				await expect(status.locator("[aria-hidden=true]")).toHaveCount(0);
				await expect(avatar).toHaveAttribute("data-bot-presence", "working");
				const caption = await status.boundingBox();
				if (!caption) throw new Error("Missing Bot progress");
				expect(caption.x + caption.width / 2).toBeCloseTo(center, 0);
				expect(caption.y).toBeGreaterThanOrEqual(avatarBox.y + avatarBox.height);
				expect(logBox.y).toBeGreaterThan(caption.y + caption.height);
				await unchanged();
				api.updateRun({ ...run, status: "running", current: { label: "正在整理今天的会议纪要" } });
				await expect(status).toHaveText("正在整理今天的会议纪要");
				await expect(more).toBeInViewport();
				await unchanged();
				await page.screenshot({ path: info.outputPath(`${viewport}-agent.png`), animations: "disabled" });
				api.updateRun({ ...run, status: "completed" });
				await expect(status).toHaveCount(0);
				await expect(avatar).toHaveAttribute("data-bot-presence", "idle");
				await expect(heading.locator("[data-chat-agent-name]")).toHaveText(bot.displayName);
				await unchanged();
				if (phone) {
					await header.getByRole("button", { name: "设置", exact: true }).click();
					await expect(page).toHaveURL(/\/me$/);
					const me = page.getByRole("dialog", { name: "我", exact: true });
					await expect(me.getByRole("button", { name: "账号与安全", exact: true })).toBeVisible();
					// The phone's 「我」 comes in from the left, so it closes with a round button at the right.
					const accountBack = me.getByRole("button", { name: "关闭", exact: true });
					await expect(accountBack).toHaveText("");
					await expect(me.getByRole("button", { name: "返回", exact: true })).toHaveCount(0);
					await page.screenshot({
						path: info.outputPath("phone-agent-account-settings.png"),
						animations: "disabled",
					});
					await accountBack.click();
					await expect(page).toHaveURL(/\/ai$/);
					await openBotStatus(page);
					const statusPanel = page.getByRole("dialog", { name: "Bot 状态", exact: true });
					await statusPanel.getByRole("radio", { name: "设定" }).click();
					await statusPanel.getByRole("button", { name: "基本资料", exact: true }).click();
					const botDetail = page.getByRole("dialog", { name: "基本资料", exact: true });
					const settings = botDetail.getByRole("region", { name: "基本资料", exact: true });
					await expect(settings.getByText(`@${bot.handle}`, { exact: true })).toHaveCount(0);
					const botBack = botDetail.getByRole("button", { name: "返回", exact: true });
					await expect(botBack).toHaveText("");
					await page.screenshot({ path: info.outputPath("phone-agent-bot-settings.png"), animations: "disabled" });
					await botBack.click();
					await expect(botDetail).toHaveCount(0);
					await expect(statusPanel.getByRole("radio", { name: "设定" })).toBeChecked();
					await statusPanel.getByRole("button", { name: "关闭", exact: true }).click();
					await expect(statusPanel).toHaveCount(0);
					await expect(page).toHaveURL(/\/ai$/);
					await expect(avatar).toBeVisible();
					await expect(status).toHaveCount(0);
				}
			});
		}
	});
}

test("desktop main Bot opens on the latest messages under its floating heading", async ({ page }, info) => {
	const history = Array.from({ length: 32 }, (_, index) =>
		message(
			`message-${String(index).padStart(2, "0")}`,
			`会议纪要 ${index}，整理已确认的待办和时间。`,
			index % 2 === 0,
		),
	);
	await isolateChat(page, { items: history });
	await page.goto("/messages");
	const detail = page.locator('[data-page-layer="detail"]');
	const header = detail.locator("[data-floating-frame-header]");
	const more = header.getByRole("button", { name: "Bot 状态", exact: true });
	await expect(more).toBeVisible();
	await expect(detail.getByText(history.at(-1)?.body ?? "", { exact: true })).toBeInViewport();
	const avatar = header.locator("[data-chat-agent-avatar]");
	await expect(header.locator("[data-chat-agent-name]")).toHaveText(accountBot.displayName);
	await expect(avatar).toHaveCSS("border-radius", "9999px");
	await expectBotBubble(avatar);
	const [headerBox, avatarBox] = await Promise.all([header.boundingBox(), avatar.boundingBox()]);
	if (!headerBox || !avatarBox) throw new Error("Expected a visible floating Bot avatar");
	const inset = await expectHeaderFade(header);
	expect(avatarBox.y).toBeGreaterThan(headerBox.y + inset);
	await expect
		.poll(() =>
			header.evaluate((element) => {
				const scroll = element.nextElementSibling;
				if (!scroll) return false;
				const top = scroll.getBoundingClientRect().top;
				const heading = element.getBoundingClientRect();
				return (
					top === heading.top &&
					[...scroll.querySelectorAll(".message-bubble")].some((bubble) => {
						const box = bubble.getBoundingClientRect();
						return box.bottom > top && box.top < heading.bottom;
					})
				);
			}),
		)
		.toBe(true);
	const scroll = detail.locator("[data-conversation-scroll]");
	const heading = header.locator("[data-chat-agent-title]");
	const toDistance = async (distance: number) => {
		await scroll.evaluate((el, px) => {
			el.scrollTo({ top: el.scrollHeight - el.clientHeight - px, behavior: "smooth" });
		}, distance);
		await expect
			.poll(() => scroll.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
			.toBeCloseTo(distance, 0);
	};
	await toDistance(200);
	await expect(heading).toHaveAttribute("data-reading", "true");
	await expect.poll(async () => (await avatar.boundingBox())?.width).toBeCloseTo(avatarBox.width * 0.625, 0);
	expect(await header.boundingBox()).toEqual(headerBox);
	expect(await expectHeaderFade(header)).toBeCloseTo(inset, 0);
	const compact = await avatar.boundingBox();
	if (!compact) throw new Error("Missing compact identity");
	// The face arrives before the caption. Wait for the second half of the fold.
	await expect
		.poll(() =>
			heading.locator("[data-chat-agent-name]").evaluate((node) => {
				const box = node.getBoundingClientRect();
				return box.y + box.height / 2;
			}),
		)
		.toBeCloseTo(compact.y + compact.height / 2, 0);
	await scroll.evaluate((el) => el.scrollTo({ top: 0, behavior: "smooth" }));
	await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(0);
	expect(await scroll.evaluate((el) => parseFloat(getComputedStyle(el).paddingTop))).toBeCloseTo(headerBox.height, 0);
	await toDistance(80);
	await expect(heading).toHaveAttribute("data-reading", "true");
	await page.screenshot({ path: info.outputPath("desktop-primary-scrolled.png"), animations: "disabled" });
	await toDistance(0);
	await expect(heading).not.toHaveAttribute("data-reading");
	await expect.poll(async () => (await avatar.boundingBox())?.width).toBeCloseTo(avatarBox.width, 0);
	expect(await header.boundingBox()).toEqual(headerBox);
	expect(await expectHeaderFade(header)).toBeCloseTo(inset, 0);
	const dock = page.locator("[data-detail-dock]");
	const statusPanel = page.getByRole("dialog", { name: "Bot 状态", exact: true });
	const statusName = statusPanel.getByText(accountBot.displayName, { exact: true });
	await openBotStatus(page);
	await expect(statusName).toBeVisible();
	await more.click();
	await expect(dock).toHaveAttribute("aria-hidden", "true");
	await expect(statusPanel).toHaveCount(0);
	await openBotStatus(page);
	await expect(statusName).toBeVisible();
	await page.screenshot({ path: info.outputPath("desktop-primary-bot-status.png"), animations: "disabled" });
	await expect(statusPanel.getByRole("button", { name: "关闭", exact: true })).toHaveCount(0);
	await more.click();
	await expect(statusPanel).toHaveCount(0);
	await expect(dock).toHaveAttribute("aria-hidden", "true");
	await expect(more).toBeFocused();
	await openBotStatus(page);
	await expect(statusName).toBeVisible();
});

test("The empty Agent conversation retains its label and one avatar", async ({ page }) => {
	await isolateChat(page, { items: [] });
	await page.goto(`/messages/${conversation.id}`);
	const detail = page.locator('[data-page-layer="detail"]');
	await expect(detail.getByText("还没有消息", { exact: true })).toBeVisible();
	await expect(detail.locator("[data-chat-agent-title] [data-avatar-fallback]")).toHaveCount(1);
	await expect(detail.locator("[data-frame-scroll] [data-avatar-fallback]")).toHaveCount(0);
});

test("Agent visit with an owner keeps participant avatars", async ({ page }) => {
	const visit: Conversation = {
		...chats.agent,
		members: [self, bot, teammate],
		visit: { id: "visit", role: "visitor", state: "open", trialSent: 0, trialLimit: 3, botId: bot.memberId },
	};
	await isolateChat(page, {
		items: [
			from(visit, self, 1, "请确认这份材料。"),
			from(visit, bot, 2, "好的，我来帮你核对。"),
			from(visit, teammate, 3, "这一条由我补充。"),
		],
	});
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [visit] } }));
	await page.goto(`/messages/${visit.id}`);
	const identity = page.locator("[data-chat-agent-title]");
	await expect(identity.locator("[data-bot-display-name]")).toHaveText(bot.displayName);
	await expect(identity.locator("[data-bot-owner]")).toHaveAttribute("title", "他人的 Bot");
	await expect(page.getByRole("log").locator("[data-message-sender-avatar]")).toHaveCount(3);
});

test("a long live step never moves or reloads a custom avatar on a small screen", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await page.emulateMedia({ reducedMotion: "no-preference" });
	const assistant = { ...bot, avatarUrl: "/favicon.svg" };
	const api = await isolateChat(page, {
		locale: "en",
		members: [self, assistant],
		items: [message("message-01", "Plan", true), message("message-02", "Ready")],
	});
	await page.goto("/ai");
	const heading = page.locator("[data-chat-agent-title]");
	const image = heading.locator("[data-chat-agent-avatar] img");
	await expect(page.getByRole("log")).toBeVisible();
	await expect.poll(api.connected).toBe(true);
	await expect(image).toBeVisible();
	await expect(image).toHaveCSS("opacity", "1");
	const photo = heading.locator("[data-chat-agent-avatar] > span").first();
	const motion = heading.locator("[data-bot-action]");
	await expect(photo).toHaveCSS("opacity", "1");
	await expect(motion).toHaveCount(0);
	const initial = await image.elementHandle();
	const box = await image.boundingBox();
	const label = "Reading the notes left after last week’s meetings ".repeat(6).trim();
	api.update({
		...message("message-02", "Working", false, true),
		version: 2,
		run: { ...run, conversationId: conversation.id, status: "running", current: { label } },
	});
	const status = heading.getByRole("status");
	await expect(status).toHaveAccessibleName(label);
	await expect(status).toBeInViewport({ ratio: 1 });
	expect(await status.evaluate((node) => node.scrollHeight <= node.clientHeight)).toBe(true);
	expect(await image.evaluate((node, prior) => node === prior, initial)).toBe(true);
	expect(await image.boundingBox()).toEqual(box);
	await expect(photo).toHaveCSS("opacity", "1");
	await expect(motion).toHaveCount(0);
	expect(
		await heading.locator("[data-chat-agent-avatar]").evaluate((node) => node.getAnimations({ subtree: true }).length),
	).toBe(0);
	api.updateRun({ ...run, conversationId: conversation.id, status: "completed" });
	await expect(status).toHaveCount(0);
	await expect(photo).toHaveCSS("opacity", "1");
	await expect(motion).toHaveCount(0);
	expect(await image.evaluate((node, prior) => node === prior, initial)).toBe(true);
	expect(await image.boundingBox()).toEqual(box);
});
