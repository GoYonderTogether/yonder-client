import { devices, expect, type Locator, type Page, test } from "@playwright/test";
import type { ItemDetail, MemoryDayPage } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, person } from "./chat-fixture.ts";

const friend = { ...person, id: "fold-friend", handle: "zhixia", displayName: "知夏", avatarColor: "5" };
const task: ItemDetail = {
	id: "fold-review",
	source: "conversation",
	title: "整理周末读书会计划",
	state: "completed",
	botMemberId: bot.id,
	conversationId: "fold-review",
	startedAt: "2026-11-28T09:00:00Z",
	endedAt: "2026-11-28T09:01:00Z",
	failureReason: null,
	result: null,
	instruction: null,
	steps: [],
	cancellable: false,
	pausable: false,
};
const memory: MemoryDayPage = {
	items: [
		{
			date: "2026-11-28",
			state: "ready",
			failure: null,
			digest: { steps: null, places: 0, photos: 0 },
			digestPath: null,
			blocks: [
				{
					type: "entry",
					entry: {
						id: "fold-reading",
						at: "2026-11-28T10:00:00Z",
						endsAt: null,
						kind: "other",
						size: "note",
						activity: "book",
						title: "读书会笔记",
						text: null,
						body: "下一次一起聊《小王子》。",
						place: null,
						media: [],
						mediaCount: 0,
						materials: [],
						tags: [],
						people: [],
						quote: null,
						links: [],
						visibility: "private",
						weight: 2,
						sources: [],
						deletable: true,
					},
				},
			],
		},
	],
	nextCursor: null,
};

async function setup(page: Page, contacts = true) {
	await isolateChat(page, { items: [] });
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: contacts ? [friend] : [] } }));
	await page.route(`**/v1/members/${friend.handle}`, (route) =>
		route.fulfill({ json: { card: { ...friend, bio: "一起记录读过的书。" }, relation: "friend" } }),
	);
	await page.route(/\/v1\/items(?:\?|$)/, (route) =>
		route.fulfill({ json: { items: [task], nextCursor: null, hasMore: false } }),
	);
	await page.route(`**/v1/items/${task.id}`, (route) => route.fulfill({ json: task }));
	await page.route(`**/v1/items/${task.id}/session`, (route) =>
		route.fulfill({ json: { conversation: { ...conversation, id: task.id, title: task.title, isPrimary: false } } }),
	);
	await page.route(`**/v1/conversations/${task.id}/messages?*`, (route) =>
		route.fulfill({
			json: {
				items: [
					{ ...message("fold-msg-01", "帮我整理下周末读书会。", true), conversationId: task.id },
					{ ...message("fold-msg-02", "我把议题和时间整理好了。"), conversationId: task.id },
				],
				nextCursor: null,
				hasMore: false,
			},
		}),
	);
	await page.route("**/v1/memory/days?*", (route) => route.fulfill({ json: memory }));
}

const elements = (page: Page) => ({
	list: page.locator('[data-work-views-area="list"]'),
	content: page.locator('main[data-work-views-area="content"]'),
	seam: page.getByRole("separator", { name: "拖动调整列表宽度", exact: true }),
	restore: page.getByRole("button", { name: "显示列表", exact: true }),
});

async function drag(page: Page, seam: Locator, delta: number) {
	const box = await seam.boundingBox();
	if (!box) throw new Error("Expected a visible list width handle");
	const x = box.x + box.width / 2;
	const y = box.y + 112;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + delta, y, { steps: 9 });
}

// Contacts is paused; its row comes back with it.
for (const [workspace, path, mainText] of [
	["tasks", "/tasks/fold-review", "整理周末读书会计划"],
	["memory", "/memory/timeline", "读书会笔记"],
] as const) {
	test(`${workspace} uses the shared list threshold and restores beside the same content`, async ({ page }, info) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.emulateMedia({ reducedMotion: "reduce" });
		await setup(page);
		await page.goto(path);
		const { list, content, seam, restore } = elements(page);
		const currentContent = content.getByText(mainText, { exact: true }).first();
		await expect(currentContent).toBeVisible();
		await expect(seam).toHaveAttribute("aria-valuenow", "260");
		await expect(restore).toHaveCount(0);
		await drag(page, seam, 48);
		await page.mouse.up();
		await expect(seam).toHaveAttribute("aria-valuenow", "308");
		await drag(page, seam, -55);
		await page.mouse.up();
		await expect(seam).toHaveAttribute("aria-valuenow", "260");
		await expect(list).toBeVisible();
		await page.mouse.move(44, 650);
		await page.screenshot({ path: info.outputPath(`${workspace}-expanded.png`), animations: "disabled" });
		const before = await content.boundingBox();
		if (!before) throw new Error("Expected a visible workspace");
		// The product folds once the pointer passes 55% of the minimum width beyond the hard stop
		// (LIST_PANE_COLLAPSE_AT, c483c5ef0); a few pixels no longer counts.
		await drag(page, seam, -160);
		await expect(list).toBeHidden();
		await expect(restore).toBeFocused();
		await page.mouse.up();
		await expect(page).toHaveURL(new RegExp(`${path}$`));
		await expect(currentContent).toBeVisible();
		await expect.poll(async () => (await content.boundingBox())?.width).toBeGreaterThan(before.width);
		await page.mouse.move(44, 650);
		await page.screenshot({ path: info.outputPath(`${workspace}-folded.png`), animations: "disabled" });
		await restore.click();
		await expect(seam).toBeFocused();
		await expect(seam).toHaveAttribute("aria-valuenow", "260");
		await expect(restore).toHaveCount(0);
		await expect(page).toHaveURL(new RegExp(`${path}$`));
		await expect(currentContent).toBeVisible();
		await expect.poll(() => content.boundingBox()).toEqual(before);
	});
}

// Contacts is paused; restore this with it.
test.skip("an empty Contacts workspace can restore the list and other tabs stay independent", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await setup(page, false);
	await page.goto("/contacts");
	const { list, seam, restore } = elements(page);
	await drag(page, seam, -160);
	await page.mouse.up();
	await expect(restore).toBeVisible();
	await page.getByRole("navigation").getByRole("button", { name: "事情", exact: true }).click();
	await expect(list).toBeVisible();
	await page.getByRole("navigation").getByRole("button", { name: "联系人", exact: true }).click();
	await expect(list).toBeHidden();
	await restore.click();
	await expect(list).toBeVisible();
});

test("narrow desktop and phone use their regular navigation rather than a folded list", async ({ page, browser }) => {
	await setup(page);
	await page.setViewportSize({ width: 1440, height: 900 });
	// A folded list is only offered beside a workspace with content (canFold needs the detail pane).
	await page.goto(`/tasks/${task.id}`);
	const { list, seam, restore } = elements(page);
	await drag(page, seam, -400);
	await page.waitForTimeout(100);
	await page.mouse.up();
	await page.waitForTimeout(300);
	await expect(restore).toBeVisible();
	await page.setViewportSize({ width: 850, height: 900 });
	// Medium navigation takes over temporarily. Returning to wide restores the previous choice.
	await expect(seam).toHaveCount(0);
	await expect(restore).toHaveCount(0);
	await expect(page.getByRole("button", { name: "返回", exact: true })).toBeVisible();
	await page.setViewportSize({ width: 1440, height: 900 });
	await expect(restore).toBeVisible();
	await expect(list).toBeHidden();
	await restore.click();
	await expect(seam).toBeVisible();
	await expect(list).toBeVisible();
	const phone = await browser.newContext({ ...devices["iPhone 13"], serviceWorkers: "block" });
	try {
		const mobile = await phone.newPage();
		await setup(mobile);
		await mobile.goto("/tasks");
		await expect(elements(mobile).list).toBeVisible();
		await expect(elements(mobile).seam).toHaveCount(0);
		await expect(elements(mobile).restore).toHaveCount(0);
	} finally {
		await phone.close();
	}
});
