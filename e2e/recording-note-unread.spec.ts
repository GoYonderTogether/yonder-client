import { expect, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

test.use({
	viewport: { width: 390, height: 844 },
	isMobile: true,
	hasTouch: true,
	userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
});

test("opening the owning Bot chat reads the recording capsule and leaves later unread intact", async ({
	page,
}, testInfo) => {
	const older = message("message-01", "旧的回复");
	// Actual API shape from toChatMessage: a recording row is exposed as blank text with a meeting.
	const recording = {
		...message("message-02", ""),
		meeting: { id: "mtg_test", title: "周五评审录音", startedAt: 10000, endedAt: 11000, durationMs: 1000 },
	};
	const next = message("message-03", "稍后发来的回复");
	const items = [older, recording];
	const group = {
		...conversation,
		id: "another-chat",
		kind: "group",
		isPrimary: false,
		title: "其他群聊",
		unreadCount: 2,
	};
	await isolateChat(page, { items });
	let readThrough = 0;
	const reads: string[] = [];
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({ json: { items: [{ ...conversation, unreadCount: items.length - readThrough - 1 }, group] } }),
	);
	await page.route(`**/v1/conversations/${conversation.id}/read`, (route) => {
		const { messageId } = route.request().postDataJSON();
		reads.push(messageId);
		readThrough = Math.max(
			readThrough,
			items.findIndex((item) => item.id === messageId),
		);
		return route.fulfill({ json: { ok: true } });
	});

	// The phone dock no longer has a Messages tab. Observe the actual read receipts
	// before and after opening Chat from Records, including an unrelated conversation.
	const otherReads: string[] = [];
	await page.route(`**/v1/conversations/${group.id}/read`, (route) => {
		otherReads.push(route.request().postDataJSON().messageId);
		return route.fulfill({ json: { ok: true } });
	});
	const chat = page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "聊天", exact: true });
	await page.goto("/memory");
	await expect(chat).toBeVisible();
	expect(reads).toEqual([]);
	await page.screenshot({ path: testInfo.outputPath("recording-unread-before-opening.png") });
	await chat.tap();
	await expect(page.getByRole("button", { name: "查看录音笔记 · 周五评审录音" })).toBeVisible();
	await expect.poll(() => reads).toEqual([recording.id]);
	await page.screenshot({ path: testInfo.outputPath("recording-unread-after-opening.png") });
	items.push(next);
	await page.goto("/memory");
	await expect(chat).toBeVisible();
	expect(reads).toEqual([recording.id]);
	await chat.tap();
	await expect(page.getByText(next.body ?? "", { exact: true })).toBeVisible();
	await expect.poll(() => reads).toEqual([recording.id, next.id]);
	expect(otherReads).toEqual([]);
});
