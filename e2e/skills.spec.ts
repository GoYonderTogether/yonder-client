import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { SkillSummary } from "@yonder/protocol";
import { isolateChat } from "./chat-fixture.ts";

// Isolated browser regression; actual model and database acceptance runs separately.
test("skills import whole folders, load references on demand and attach an explicit choice to a message", async ({
	page,
}) => {
	const chat = await isolateChat(page);
	const description = `${"提取会议记录里的行动事项；核对时间和责任人。".repeat(12)}末尾说明`;
	const text = `---\nname: meeting-follow-up\ndescription: ${description}\nmetadata: { display-name-zh: 会议跟进 }\n---\nRead references/guide.md.`;
	const files: Record<string, string> = { "SKILL.md": text, "references/guide.md": "Keep missing owners unassigned." };
	const platform: SkillSummary = {
		id: "skill-platform",
		name: "meeting-follow-up",
		description: "Internal prompt. Never show these instructions.",
		display: { zh: { name: "会议跟进", description: "从会议记录提取待办事项。" } },
		source: "platform",
		enabled: true,
		revision: "r1",
		canEdit: false,
		files: Object.keys(files),
		updatedAt: "2026-11-15T00:00:00Z",
	};
	let items = [platform];

	let replacement: unknown;
	let imported: unknown;
	const readPaths: string[] = [];
	await page.route("**/v1/skills**", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const id = url.pathname.split("/")[3];
		if (request.method() === "POST") {
			imported = request.postDataJSON();
			const added = {
				...platform,
				display: {},
				displayNameZh: "会议跟进",
				description,
				id: "skill-user",
				source: "user" as const,
				canEdit: true,
			};
			items = [...items, added];
			return route.fulfill({ json: added });
		}
		const entry = items.find((item) => item.id === id);
		if (request.method() === "PATCH" && entry) {
			replacement = request.postDataJSON();
			Object.assign(entry, replacement);
			return route.fulfill({ json: entry });
		}
		if (request.method() === "DELETE") {
			items = items.filter((item) => item.id !== id);
			return route.fulfill({ json: { ok: true } });
		}
		if (url.pathname.endsWith("/files")) {
			const path = url.searchParams.get("path") ?? "";
			readPaths.push(path);
			return route.fulfill({ json: { id, revision: "r1", path, content: files[path] } });
		}
		return route.fulfill({ json: entry ?? { items } });
	});
	const folder = await mkdtemp(join(tmpdir(), "yonder-skill-import-"));
	try {
		await mkdir(join(folder, "references"));
		await Promise.all(Object.entries(files).map(([path, content]) => writeFile(join(folder, path), content)));
		await page.goto("/me/skills");
		await expect(page.getByText("会议跟进", { exact: true })).toBeVisible();
		expect(readPaths).toEqual([]);
		await page.getByRole("button", { name: "会议跟进", exact: false }).click();
		const pane = page.locator("[data-detail-pane]");
		await expect(pane.getByRole("tab", { name: "会议跟进", exact: true })).toBeVisible();
		await expect(pane.getByText("从会议记录提取待办事项。")).toBeVisible();
		await expect(page.getByText(/Internal prompt/)).toHaveCount(0);
		await expect(pane.locator("summary")).toHaveCount(0);
		expect(readPaths).toEqual([]);
		await expect(page.getByRole("button", { name: "删除技能" })).toHaveCount(0);
		await page.screenshot({ path: test.info().outputPath("desktop-skill-detail.png"), animations: "disabled" });
		await pane.getByRole("button", { name: "关闭全部", exact: true }).click();
		await page.getByRole("button", { name: "导入技能", exact: true }).click();
		await expect(page.getByRole("heading", { name: "导入技能", exact: true })).toBeVisible();
		await page.locator('input[aria-label="选择文件夹"]').setInputFiles(folder);
		await expect(page.getByRole("status").filter({ hasText: /^已选择 2 个文件$/ })).toBeVisible();
		await page.getByRole("button", { name: "导入技能", exact: true }).click();
		await expect(page.getByRole("button", { name: "删除技能" })).toBeVisible();
		const fullDescription = page.locator("p").filter({ hasText: description });
		await expect(fullDescription).toBeVisible();
		expect(await fullDescription.evaluate((el) => el.scrollHeight === el.clientHeight)).toBe(true);
		expect(readPaths).toEqual([]);
		await page.locator("summary").filter({ hasText: "文件" }).click();
		await expect(page.locator("pre")).toContainText(text);
		await page.getByRole("button", { name: "技能文件: SKILL.md" }).click();
		await page.getByRole("option", { name: "references/guide.md" }).click();
		await expect(page.locator("pre")).toContainText(files["references/guide.md"] ?? "");
		expect(readPaths).toContain("references/guide.md");
		await page.getByRole("button", { name: "替换技能文件" }).click();
		await expect(page.getByRole("heading", { name: "替换技能文件", exact: true })).toBeVisible();
		expect(imported).toEqual({ files });
		await page.locator('input[aria-label="选择文件夹"]').setInputFiles(folder);
		await page.getByRole("button", { name: "保存", exact: true }).click();
		await expect.poll(() => replacement).toEqual({ files, expectedRevision: "r1" });
		await page.goto("/messages/main");
		const input = page.getByRole("textbox", { name: "和 界面验收 BOT 说…" });
		await input.fill("/meeting-follow-up");
		await page.getByRole("option").filter({ hasText: "我的技能" }).click();
		await expect(input).toHaveValue("/会议跟进 ");
		await input.press("End");
		await input.pressSequentially("请整理这份会议纪要中的后续事项。");
		await page.getByRole("button", { name: "发送", exact: true }).click();
		await expect.poll(() => chat.sent.length).toBe(1);
		expect(chat.sent[0]).toMatchObject({ skillIds: ["skill-user"] });
		await expect(input).toHaveValue("");
		await expect(page.getByRole("listbox")).toHaveCount(0);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto("/me/skills");
		await expect(page.getByRole("searchbox", { name: "搜索技能" })).toBeVisible();
		await expect(page.locator("li button").filter({ hasText: "会议跟进" })).toHaveText([
			`会议跟进${description}`,
			"会议跟进从会议记录提取待办事项。",
		]);
		const preview = page.locator("li button span").getByText(description, { exact: true });
		expect(
			await preview.evaluate((el) => {
				const style = getComputedStyle(el);
				return (
					el.scrollHeight > el.clientHeight && el.clientHeight <= Math.ceil(2 * Number.parseFloat(style.lineHeight))
				);
			}),
		).toBe(true);
		await page.getByRole("searchbox", { name: "搜索技能" }).fill("末尾说明");
		await expect(page.locator("li button").filter({ hasText: "会议跟进" })).toHaveCount(1);
		await expect(preview).toBeVisible();
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
});

test.describe("phone skill reader", () => {
	test.use({
		viewport: { width: 390, height: 844 },
		userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari",
		isMobile: true,
		hasTouch: true,
	});
	test("opens one skill and returns to the filtered list", async ({ page }, info) => {
		await isolateChat(page);
		const skill: SkillSummary = {
			id: "skill-platform",
			name: "meeting-follow-up",
			displayNameZh: "会议跟进",
			description: "Extract agreed actions from meeting notes.",
			source: "platform",
			enabled: true,
			revision: "r1",
			canEdit: false,
			files: ["SKILL.md"],
			updatedAt: "2026-11-15T00:00:00Z",
		};
		await page.route("**/v1/skills**", (route) => {
			const path = new URL(route.request().url()).pathname;
			return route.fulfill({
				json: path.endsWith("/files")
					? { id: skill.id, revision: skill.revision, path: "SKILL.md", content: "Keep missing owners unassigned." }
					: path.endsWith(skill.id)
						? skill
						: { items: [skill] },
			});
		});
		await page.goto("/me/skills");
		const search = page.getByRole("searchbox", { name: "搜索技能" });
		await search.fill("会议跟进");
		await page.getByRole("button", { name: /会议跟进/ }).click();
		const detail = page.locator('[data-page-layer="side"]');
		await expect(detail.getByText(skill.description)).toBeVisible();
		await expect(detail.getByText("Keep missing owners unassigned.")).toHaveCount(0);
		await expect(detail.getByRole("tab")).toHaveCount(0);
		await page.screenshot({ path: info.outputPath("phone-skill-detail.png"), animations: "disabled" });
		await detail.getByRole("button", { name: "返回", exact: true }).click();
		await expect(search).toHaveValue("会议跟进");
	});
});

test("English skill names with spaces bind to their ID in chat", async ({ page }) => {
	const chat = await isolateChat(page, { locale: "en" });
	const skill: SkillSummary = {
		id: "skill-en",
		name: "meeting-follow-up",
		displayNameZh: "会议跟进",
		display: { en: { name: "Meeting follow up", description: "List next steps." } },
		description: "Internal prompt",
		source: "platform",
		enabled: true,
		revision: "r1",
		canEdit: true,
		files: ["SKILL.md"],
		updatedAt: "2026-11-15T00:00:00Z",
	};
	await page.route("**/v1/skills**", (route) => route.fulfill({ json: { items: [skill] } }));
	await page.goto("/messages/main");
	const input = page.getByRole("textbox", { name: /^Message 界面验收/ });
	await input.fill("/meeting-follow-up");
	const option = page.getByRole("option").filter({ hasText: "Meeting follow up" });
	await expect(option).toContainText("List next steps.");
	await expect(option).not.toContainText("会议跟进");
	await option.click();
	await expect(input).toHaveValue("/Meeting follow up ");
	await input.press("End");
	await input.pressSequentially("List action items.");
	await page.getByRole("button", { name: "Send", exact: true }).click();
	await expect.poll(() => chat.sent[0]).toMatchObject({ skillIds: ["skill-en"] });
});
