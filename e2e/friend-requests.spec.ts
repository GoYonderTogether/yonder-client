import { expect, type Page, test } from "@playwright/test";
import type { FriendRequest } from "@yonder/protocol";
import { conversation, isolateChat, message, person } from "./chat-fixture.ts";

for (const mobile of [false, true]) {
	// Contacts is paused; restore this with it.
	test.skip(`friend request shares accepted state across contacts and notifications (${mobile ? "mobile" : "desktop"})`, async ({
		page,
	}, info) => {
		await page.setViewportSize({ width: mobile ? 390 : 1440, height: 900 });
		if (mobile)
			await page.addInitScript(() =>
				Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (Linux; Android 14) Mobile" }),
			);
		const api = await isolateChat(page, { locale: "en", items: [] });
		let request: FriendRequest = {
			id: "request-1",
			sender: { ...person, id: "friend", displayName: "Alice", handle: "alice" },
			recipient: person,
			status: "pending",
			createdAt: "2026-11-18T00:00:00Z",
			acceptedAt: null,
			version: 1,
		};
		let sent: FriendRequest = {
			...request,
			id: "request-sent",
			sender: person,
			recipient: { ...request.sender, id: "sent-friend", handle: "robin", displayName: "Robin" },
		};
		const history: FriendRequest = {
			...request,
			id: "request-history",
			sender: { ...request.sender, id: "history-friend", handle: "charlie", displayName: "Charlie" },
			status: "accepted",
			acceptedAt: "2026-11-18T00:01:00Z",
		};
		const direct = {
			...conversation,
			id: "friend-chat",
			isPrimary: false,
			members: [conversation.members[0], { ...request.sender, memberId: request.sender.id }],
		};
		const robinChat = {
			...direct,
			id: "robin-chat",
			members: [conversation.members[0], { ...sent.recipient, memberId: sent.recipient.id }],
		};
		let acceptAttempts = 0;
		let respondToAccept: () => void = () => {};
		const acceptGate = new Promise<void>((resolve) => {
			respondToAccept = resolve;
		});
		await page.route("**/v1/contacts", (route) =>
			route.fulfill({
				json: {
					items: [
						...(request.status === "accepted" ? [request.sender] : []),
						...(sent.status === "accepted" ? [sent.recipient] : []),
					],
				},
			}),
		);
		await page.route("**/v1/members/alice", (route) =>
			route.fulfill({
				json: { card: { ...request.sender, owner: null }, relation: "contact", memberId: request.sender.id },
			}),
		);
		const notice = {
			...conversation,
			id: "notifications",
			kind: "system" as const,
			isPrimary: false,
			title: null,
			members: [],
			lastMessage: { id: "notice-01", type: "text" as const, body: "好友申请", createdAt: request.createdAt },
		};
		await page.route("**/v1/conversations", (route) =>
			route.fulfill({
				json: {
					items: [
						conversation,
						notice,
						...(request.status === "accepted" ? [direct] : []),
						...(sent.status === "accepted" ? [robinChat] : []),
					],
				},
			}),
		);
		await page.route("**/v1/conversations/notifications/messages*", (route) =>
			route.fulfill({
				json: {
					items: [{ ...message("notice-01", "好友申请"), conversationId: notice.id, friendRequestId: request.id }],
					nextCursor: null,
					hasMore: false,
				},
			}),
		);
		await page.route("**/v1/friend-requests**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path.endsWith("/accept")) {
				if (++acceptAttempts === 1) {
					await acceptGate;
					return route.fulfill({ status: 400, json: { error: { code: "bad_request" } } });
				}
				request = { ...request, status: "accepted", acceptedAt: "2026-11-18T00:01:00Z", version: 2 };
				return route.fulfill({ json: { request, conversation: direct } });
			}
			return route.fulfill({
				json: path.endsWith("/friend-requests")
					? { items: [history, request, sent] }
					: { request: [history, sent, request].find(({ id }) => path.endsWith(`/${id}`)) },
			});
		});
		await page.goto("/messages/notifications");
		await expect(page.getByRole("button", { name: "Accept", exact: true })).toBeVisible();
		await expect(page.locator("textarea")).toHaveCount(0);
		const navigation = page.getByRole("navigation", { name: "Main navigation" });
		if (mobile) {
			await page.goto("/messages");
			await expect(navigation.getByRole("button", { name: "Contacts", exact: true })).toHaveCount(0);
			await page.getByRole("button", { name: "New chat", exact: true }).click();
			await page.getByRole("menuitem", { name: "Contacts", exact: true }).click();
			await expect(page).toHaveURL(/\/messages$/);
		} else {
			await navigation.getByRole("button", { name: "Contacts", exact: true }).click();
			await expect(page).toHaveURL(/\/contacts$/);
		}
		const contacts = mobile
			? page.getByRole("dialog", { name: "Contacts", exact: true })
			: page.getByRole("complementary");
		const contactsTab = contacts.getByRole("radio", { name: "Contacts", exact: true });
		const requestsTab = contacts.getByRole("radio", { name: "Friend requests", exact: true });
		const details = mobile ? contacts : page.getByRole("main");
		const select = (name: string) => contacts.getByRole("button", { name: new RegExp(name) }).click();
		const backToRequests = () => details.getByRole("button", { name: "Back", exact: true }).click();
		const accept = details.getByRole("button", { name: "Accept", exact: true });
		const goToChat = details.getByRole("button", { name: "Go to chat", exact: true });
		await expect(contactsTab).toBeChecked();
		await expect(contacts.getByText("No contacts yet")).toBeVisible();

		await requestsTab.click();
		await expect(requestsTab).toBeChecked();
		if (!mobile) {
			await expect(details.getByText("Select a friend request")).toBeVisible();
			await expect(details.locator("textarea")).toHaveCount(0);
		}
		await select("Robin");
		await expect(details.getByRole("heading", { name: "Robin" })).toBeVisible();
		await expect(details.getByText("Waiting for them to accept", { exact: true })).toBeVisible();
		await expect(accept).toHaveCount(0);
		await expect(goToChat).toHaveCount(0);
		await expect.poll(api.connected).toBe(true);
		sent = { ...sent, status: "accepted", acceptedAt: "2026-11-18T00:01:00Z", version: 2 };
		api.updateFriendRequest(sent);
		await expect(details.getByText("Waiting for them to accept", { exact: true })).toHaveCount(0);
		await expect(goToChat).toBeVisible();
		await backToRequests();

		await select("Charlie");
		await expect(details.getByRole("heading", { name: "Charlie" })).toBeVisible();
		await expect(details.getByText("Can’t chat right now", { exact: true })).toBeVisible();
		await expect(goToChat).toHaveCount(0);
		await backToRequests();

		await select("Alice");
		await expect(details.getByRole("heading", { name: "Alice" })).toBeVisible();
		if (!mobile) await expect(page).toHaveURL(/\/contacts\/requests\/request-1$/);
		await expect(details.getByText("Sent you a friend request", { exact: true })).toBeVisible();
		await expect(details.locator("textarea")).toHaveCount(0);
		await page.screenshot({ path: info.outputPath("incoming-request.png"), animations: "disabled" });

		await accept.click();
		try {
			await expect(details.getByRole("button", { name: "Accepting…", exact: true })).toBeDisabled();
		} finally {
			respondToAccept();
		}
		await expect(details.getByRole("alert")).toBeVisible();
		await details.getByRole("button", { name: "Try again", exact: true }).click();
		await expect(goToChat).toBeVisible();
		expect(acceptAttempts).toBe(2);
		await expect(details.getByRole("heading", { name: "Alice" })).toBeVisible();
		await expect(details.locator("textarea")).toHaveCount(0);
		if (!mobile) {
			await expect(requestsTab).toBeChecked();
			await expect(page).toHaveURL(/\/contacts\/requests\/request-1$/);
			await page.screenshot({ path: info.outputPath("accepted-desktop.png"), animations: "disabled" });
			await page.setViewportSize({ width: 500, height: 844 });
			await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "compact");
			await expect(goToChat).toBeVisible();
			await page.screenshot({ path: info.outputPath("accepted-compact.png"), animations: "disabled" });
		} else {
			await page.screenshot({ path: info.outputPath("accepted-phone.png"), animations: "disabled" });
		}
		await goToChat.click();
		await expect(page).toHaveURL(/\/messages\/friend-chat$/);
		const input = page.getByRole("main").getByRole("textbox", { name: "Message Alice", exact: true });
		await expect(input).toBeEditable();
		await input.fill("Hi Alice");
		const sentMessage = page.waitForRequest(
			(request) => request.method() === "POST" && request.url().endsWith("/v1/conversations/friend-chat/messages"),
		);
		await page.getByRole("main").getByRole("button", { name: "Send", exact: true }).click();
		expect((await sentMessage).postDataJSON().body).toBe("Hi Alice");
		await expect(page).toHaveURL(/\/messages\/friend-chat$/);

		await page.goto("/messages/notifications");
		await expect(page.getByRole("status").filter({ hasText: "Accepted" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Accept", exact: true })).toHaveCount(0);
	});
}

// Friend requests live on the paused contacts area; restore with it.
test.skip("friend requests recover from a failed load and a failed chat open", async ({ page }) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	await isolateChat(page, { locale: "en", items: [] });
	const avatarUrl = "/files/friend-request-avatar-contact.png";
	const peer = { ...person, id: "friend", handle: "alice", displayName: "Alice", avatarUrl };
	const accepted: FriendRequest = {
		id: "accepted",
		sender: peer,
		recipient: person,
		status: "accepted",
		createdAt: "2026-11-18T00:00:00Z",
		acceptedAt: "2026-11-18T00:01:00Z",
		version: 2,
	};
	const direct = {
		...conversation,
		id: "friend-chat",
		isPrimary: false,
		members: [conversation.members[0], { ...peer, memberId: peer.id }],
	};
	let failedList = false;
	let openAttempts = 0;
	let established = false;
	await page.route("**/v1/friend-requests", (route) => {
		if (failedList) return route.fulfill({ json: { items: [accepted] } });
		failedList = true;
		return route.fulfill({ status: 400, json: { error: { code: "bad_request" } } });
	});
	await page.route("**/v1/friend-requests/accepted", (route) => route.fulfill({ json: { request: accepted } }));
	let respondToDetail: () => void = () => {};
	const detailGate = new Promise<void>((resolve) => {
		respondToDetail = resolve;
	});
	await page.route("**/v1/friend-requests/missing", async (route) => {
		await detailGate;
		return route.fulfill({ status: 404, json: { error: { code: "not_found" } } });
	});
	await page.route("**/v1/contacts", (route) => {
		if (route.request().method() !== "POST") return route.fulfill({ json: { items: [peer] } });
		if (++openAttempts === 1) return route.fulfill({ status: 400, json: { error: { code: "bad_request" } } });
		established = true;
		return route.fulfill({ json: { conversation: direct } });
	});
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({ json: { items: established ? [conversation, direct] : [conversation] } }),
	);

	const mediaRequests: string[] = [];
	page.on("request", (request) => {
		const path = new URL(request.url()).pathname;
		if (path === avatarUrl || /^\/v1\/.*(?:sign|download)/.test(path)) mediaRequests.push(path);
	});
	await page.route(`**${avatarUrl}`, (route) =>
		route.fulfill({
			path: "apps/web/public/icon-192.png",
			headers: { "cache-control": "public, max-age=31536000, immutable" },
		}),
	);
	const cdp = await page.context().newCDPSession(page);
	await cdp.send("Network.setCacheDisabled", { cacheDisabled: false });

	await page.goto("/contacts");
	const list = page.getByRole("complementary");
	const details = page.getByRole("main");
	await list.getByRole("radio", { name: "Friend requests", exact: true }).click();
	await expect(page.getByText("Couldn’t load friend requests", { exact: true }).first()).toBeVisible();
	await page.getByRole("button", { name: "Try again", exact: true }).first().click();
	const row = list.getByRole("button", { name: /Alice/ });
	await expect.poll(() => row.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
	expect(mediaRequests).toEqual([avatarUrl]);
	await row.click();
	await expect
		.poll(() => details.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth))
		.toBeGreaterThan(0);
	expect(mediaRequests).toEqual([avatarUrl]);
	await details.getByRole("button", { name: "Go to chat", exact: true }).click();
	await expect(details.getByText("Couldn’t open the chat", { exact: true })).toBeVisible();
	await expect(page).toHaveURL(/\/contacts\/requests\/accepted$/);
	await details.getByRole("button", { name: "Try again", exact: true }).click();
	await expect(page).toHaveURL(/\/messages\/friend-chat$/);
	await expect(details.getByRole("textbox", { name: "Message Alice", exact: true })).toBeEditable();

	await page.goto("/contacts/requests/missing");
	try {
		await expect(details.getByText("Loading…", { exact: true })).toBeVisible();
	} finally {
		respondToDetail();
	}
	await expect(details.getByText("This friend request is no longer available", { exact: true })).toBeVisible();
	await expect(details.locator("textarea")).toHaveCount(0);
});

async function isolateContact(page: Page, earlierRows = 0) {
	await isolateChat(page);
	const contact = { ...person, id: "contact-alice", handle: "alice", displayName: "林晓" };
	const neighbours = Array.from({ length: earlierRows }, (_, index) => ({
		...person,
		id: `contact-${index}`,
		handle: `contact${index}`,
		displayName: `联系人 ${index + 1}`,
	}));
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [...neighbours, contact] } }));
	await page.route("**/v1/members/alice", (route) =>
		route.fulfill({
			json: { card: { ...contact, owner: null }, relation: "contact", memberId: contact.id, conversationId: null },
		}),
	);
}

for (const hasChat of [false, true]) {
	// Contacts is paused; restore this with it.
	test.skip(`a private card reuses the friend row avatar (existing chat: ${hasChat})`, async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		const avatarUrl = "/files/private-contact-avatar.png";
		const contact = { ...person, id: "private-contact", handle: "privatefriend", displayName: "林晓", avatarUrl };
		await isolateChat(page, {
			...(hasChat && {
				members: [
					...conversation.members.filter((member) => member.memberId === person.id),
					{ ...contact, memberId: contact.id },
				],
				items: [],
			}),
		});
		await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [contact] } }));
		await page.route("**/v1/members/privatefriend", (route) =>
			route.fulfill({
				status: 404,
				json: { error: { code: "not_found", details: { reason: "member_card_private" } } },
			}),
		);
		await page.route(`**${avatarUrl}`, (route) => route.fulfill({ path: "apps/web/public/icon-192.png" }));
		await page.goto("/contacts");
		const row = page.getByRole("complementary").getByRole("button", { name: /林晓/ });
		await expect(row.locator("img")).toHaveAttribute("src", avatarUrl);
		await row.click();

		if (hasChat) await page.locator("[data-chat-identity]").click();
		const pane = hasChat ? page.locator("[data-detail-pane]") : page.getByRole("main");
		await expect(pane.getByRole("heading", { name: "名片暂不可见" })).toBeVisible();
		await expect(pane.locator(".grayscale img")).toHaveAttribute("src", avatarUrl);
		await expect(pane.getByText("这个页面不存在")).toHaveCount(0);
		await expect(pane.getByRole("button", { name: "回到应用" })).toHaveCount(0);
	});
}

// Contacts is paused; restore this with it.
test.skip("desktop Contacts keeps its selected tab across widths and navigation", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await isolateContact(page);
	await page.goto("/tasks");

	const rail = page.getByRole("navigation", { name: "主导航" });
	const contacts = rail.getByRole("button", { name: "联系人", exact: true });
	await contacts.click();
	await expect(page).toHaveURL(/\/contacts$/);
	const list = page.getByRole("complementary");
	const row = list.getByRole("button", { name: /林晓/ });
	for (const [width, mode] of [
		[1440, "wide"],
		[800, "medium"],
		[500, "compact"],
	] as const) {
		await page.setViewportSize({ width, height: 900 });
		await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", mode);
		await expect(contacts).toHaveAttribute("aria-current", "page");
		await expect(list.getByRole("heading", { name: "联系人", exact: true })).toBeVisible();
		await expect(row).toBeVisible();
		await expect(page.getByRole("dialog", { name: "联系人", exact: true })).toHaveCount(0);
	}
	await page.setViewportSize({ width: 1440, height: 900 });
	await expect(page.getByText("选择联系人查看名片")).toBeVisible();
	await row.click();
	const pane = page.locator("[data-detail-pane]");
	const profile = page.getByRole("main").getByRole("heading", { name: "林晓" });
	await expect(profile).toBeVisible();
	await expect(pane.getByRole("tab", { name: "林晓" })).toHaveCount(0);
	await expect(page).toHaveURL(/\/contacts\/profile\/alice$/);
	await page.screenshot({ path: info.outputPath("desktop-contact-detail.png"), animations: "disabled" });

	await list.getByRole("radio", { name: "好友申请", exact: true }).click();
	await expect(page).toHaveURL(/\/contacts$/);
	await expect(page.getByText("选择联系人查看名片")).toHaveCount(0);
	await expect(page.getByRole("main").getByText("暂无好友申请")).toBeVisible();
	await expect(profile).toHaveCount(0);
	await expect(list.getByRole("radio", { name: "好友申请", exact: true })).toBeChecked();

	await list.getByRole("radio", { name: "联系人", exact: true }).click();
	await page.setViewportSize({ width: 500, height: 900 });
	await row.click();
	await expect(profile).toBeVisible();
	await expect(page).toHaveURL(/\/contacts\/profile\/alice$/);
	await page.getByRole("button", { name: "返回", exact: true }).click();
	await expect(page).toHaveURL(/\/contacts$/);
	await expect(contacts).toHaveAttribute("aria-current", "page");
	await page.reload();
	await expect(row).toBeVisible();
	await page.goBack();
	await expect(page).toHaveURL(/\/tasks$/);
	await expect(rail.getByRole("button", { name: "任务", exact: true })).toHaveAttribute("aria-current", "page");
	await page.goto("/contacts/profile/alice");
	await expect(profile).toBeVisible();
	await expect(pane.getByRole("tab", { name: "林晓" })).toHaveCount(0);
	await page.goto("/@alice");
	await expect(page.getByRole("heading", { name: "林晓" })).toBeVisible();
	await expect(pane).toHaveCount(0);
});

test.describe("phone contact details", () => {
	test.use({
		viewport: { width: 390, height: 844 },
		userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari",
		isMobile: true,
		hasTouch: true,
	});
	// Contacts is paused; restore this with it.
	test.skip("opens a contact from messages in a single full-screen detail", async ({ page }, info) => {
		await isolateContact(page, 20);
		await page.goto("/messages");
		await page.getByRole("button", { name: "发起聊天", exact: true }).click();
		await page.getByRole("menuitem", { name: "联系人", exact: true }).click();
		const list = page.getByRole("dialog", { name: "联系人", exact: true });
		const contact = list.getByRole("button", { name: /林晓/ });
		const scrollTop = () => list.locator("[data-overlay-body]").evaluate((body) => body.scrollTop);
		await contact.scrollIntoViewIfNeeded();
		const before = await scrollTop();
		expect(before).toBeGreaterThan(0);
		await contact.click();
		const pane = page.locator('[data-page-layer="side"]');
		await expect(pane.getByRole("heading", { name: "林晓" })).toBeVisible();
		await expect(pane.getByRole("tab")).toHaveCount(0);
		await expect(page).toHaveURL(/\/messages$/);
		await page.screenshot({ path: info.outputPath("phone-contact-detail.png"), animations: "disabled" });
		await pane.getByRole("button", { name: "返回", exact: true }).click();
		await expect(pane).toBeHidden();
		await expect(contact).toBeVisible();
		await expect(contact).toBeFocused();
		await expect.poll(scrollTop).toBe(before);
		await expect(page).toHaveURL(/\/messages$/);
	});
});
