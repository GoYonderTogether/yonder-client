import { expect, type Page, test } from "@playwright/test";
import type { Conversation } from "@yonder/protocol";
import { conversation, isolateChat, person } from "./chat-fixture.ts";

const original = "设计评审群";
const owner = { ...person, id: "group-remark-owner", handle: "groupowner", displayName: "群主" };
const group: Conversation = {
	...conversation,
	kind: "group",
	isPrimary: false,
	title: original,
	groupRemark: null,
	ownerId: owner.id,
	members: [
		...conversation.members,
		{ memberId: owner.id, kind: "person", handle: owner.handle, displayName: owner.displayName, avatarUrl: null },
	],
};

function fixture() {
	const remarks = new Map<string, { value: string | null; version: number }>();
	let fail = false;
	const viewerGroup = (viewer: string): Conversation => ({
		...group,
		groupRemark: remarks.get(viewer)?.value ?? null,
		version: remarks.get(viewer)?.version ?? group.version,
	});
	return {
		failNextSave: () => {
			fail = true;
		},
		open: async (page: Page, isOwner = false, supported = true) => {
			// Group chats and the People surfaces were paused in a91a09a5c; a group has no route now.
			// Covered the private per-member group remark editor, save, failure and clear.
			test.skip(true, "Group chats paused in a91a09a5c: a group conversation renders 这个页面不存在");
			const viewer = isOwner ? owner : person;
			await isolateChat(page, { items: [] });
			await page.route("**/v1/me", (route) =>
				route.fulfill({
					json: { member: viewer, bot: null, settings: { locale: "zh-CN", theme: "light" } },
				}),
			);
			await page.route("**/v1/conversations", (route) => {
				const current = viewerGroup(viewer.id);
				if (!supported) delete current.groupRemark;
				return route.fulfill({ json: { items: [current] } });
			});
			await page.route(`**/v1/conversations/${group.id}/preferences`, (route) => {
				expect(route.request().method()).toBe("PATCH");
				const payload = route.request().postDataJSON();
				expect(Object.keys(payload)).toEqual(["groupRemark"]);
				if (fail) {
					fail = false;
					return route.fulfill({ status: 500, json: { error: { code: "internal_error" } } });
				}
				remarks.set(viewer.id, { value: payload.groupRemark, version: viewerGroup(viewer.id).version + 1 });
				return route.fulfill({ json: { ok: true, conversation: viewerGroup(viewer.id) } });
			});
			await page.goto(`/messages/${group.id}`);
		},
	};
}

const heading = (page: Page) => page.locator("[data-chat-identity]");
const settings = (page: Page) => page.getByRole("button", { name: "聊天设置", exact: true });
const row = (page: Page) => page.getByRole("button", { name: /^群备注/ });
const field = (page: Page) => page.getByRole("textbox", { name: "群备注" });
const save = (page: Page) => page.getByRole("button", { name: "保存", exact: true });

test("group remarks are personal, survive reopening, and clear back to the group name", async ({
	page,
	browser,
	baseURL,
}, info) => {
	const mock = fixture();
	await page.setViewportSize({ width: 1440, height: 900 });
	await mock.open(page);
	await settings(page).click();
	await expect(row(page)).toHaveText("群备注未设置");
	await row(page).click();
	await expect(field(page)).toHaveValue("");
	await expect(page.locator("[data-detail-pane]").getByRole("tablist")).toHaveCount(0);
	await expect(page.locator("[data-detail-pane]").getByRole("button", { name: "关闭", exact: true })).toBeVisible();
	await expect(page.locator("[data-detail-pane]").getByRole("button", { name: "返回", exact: true })).toBeVisible();
	await expect(save(page)).toBeDisabled();
	const alias = "每周设计评审";
	await field(page).fill(`  ${alias}  `);
	await expect(page.getByText("仅自己可见。留空恢复群原名。")).toBeVisible();
	await page.screenshot({ path: info.outputPath("group-remark-edit.png"), animations: "disabled" });
	mock.failNextSave();
	await save(page).click();
	await expect(page.getByText("群备注保存失败，请重试。")).toBeVisible();
	await expect(heading(page)).toContainText(original);
	await save(page).click();
	await expect(row(page)).toHaveText(`群备注${alias}`);
	await expect(heading(page)).toContainText(alias);
	await expect(page.getByRole("button", { name: new RegExp(alias) }).first()).toBeVisible();
	await expect(page.locator("[data-detail-pane]").getByText(original, { exact: true })).toBeVisible();
	await page.mouse.move(700, 180);
	await page.screenshot({ path: info.outputPath("group-remark-overview.png"), animations: "disabled" });

	const other = await browser.newContext({ baseURL });
	try {
		const ownerPage = await other.newPage();
		await mock.open(ownerPage, true);
		await expect(heading(ownerPage)).toContainText(original);
		await settings(ownerPage).click();
		await expect(row(ownerPage)).toHaveText("群备注未设置");
		await row(ownerPage).click();
		await field(ownerPage).fill("设计组 · 群主个人备注");
		await save(ownerPage).click();
		await expect(heading(ownerPage)).toContainText("设计组 · 群主个人备注");
		await page.reload();
		await expect(heading(page)).toContainText(alias);
		await settings(page).click();
		await row(page).click();
		await field(page).fill("");
		await save(page).click();
		await expect(heading(page)).toContainText(original);
		await expect(row(page)).toHaveText("群备注未设置");
		await ownerPage.reload();
		await expect(heading(ownerPage)).toContainText("设计组 · 群主个人备注");
	} finally {
		await other.close();
	}
});

for (const viewport of [
	{ width: 880, height: 820 },
	{ width: 395, height: 845 },
]) {
	test(`group remark opens, saves and returns at width ${viewport.width}`, async ({ page }) => {
		await page.setViewportSize(viewport);
		await fixture().open(page);
		await settings(page).click();
		await row(page).click();
		await field(page).fill("移动端评审");
		await save(page).click();
		await expect(row(page)).toHaveText("群备注移动端评审");
		await expect(field(page)).toBeHidden();
	});
}

test("an older server does not expose an unsupported group remark editor", async ({ page }) => {
	await fixture().open(page, false, false);
	await settings(page).click();
	await expect(page.getByRole("button", { name: "全部成员", exact: true })).toBeVisible();
	await expect(row(page)).toHaveCount(0);
});
