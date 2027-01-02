import { devices, expect, type Page, test } from "@playwright/test";
import type { MeetingRecord, MemoryDayPage } from "@yonder/protocol";
import { day, entry } from "../apps/web/src/pages/memory/memory-timeline-fixture.ts";
import { conversation, isolateChat, message, recordingTask } from "./chat-fixture.ts";

const parent = entry("night", "note", "夜间观测", {
	at: "2026-11-21T23:00:00+08:00",
	endsAt: "2026-11-22T01:00:00+08:00",
});
const independentBody = "乘夜班车回到市区。";
const independent = entry("return", "note", "返程", {
	at: "2026-11-22T00:40:00+08:00",
	body: independentBody,
});
const childBody = "在山顶的观测台拍下第一张星轨。";
const child = entry("photo", "note", "拍摄星轨", {
	at: "2026-11-22T00:30:00+08:00",
	body: childBody,
	links: [{ entryId: independent.id, date: "2026-11-22", label: independent.title }],
});
const firstBody = "在观测台架好三脚架。";
const first = entry("arrive", "note", "抵达山顶", {
	at: "2026-11-21T23:30:00+08:00",
	body: firstBody,
	materials: [
		{
			id: "route",
			kind: "doc",
			label: "夜班车时刻表",
			detail: null,
			attachment: { id: "timetable", kind: "file", name: "夜班车时刻表.txt", mimeType: "text/plain", size: 6 },
			url: null,
		},
	],
	links: [{ entryId: child.id, date: "2026-11-22", label: child.title }],
});
const person = {
	id: "teacher",
	name: "林老师",
	entries: [child, first].map(({ id, title, at }) => ({ id, title, date: at.slice(0, 10) })),
};
const recording: MeetingRecord = {
	id: "observatory",
	clientRecordingId: "local-observatory",
	conversationId: conversation.id,
	title: "观测记录",
	sourceState: "ended",
	startedAt: Date.parse(parent.at),
	endedAt: Date.parse(parent.at) + 60_000,
	durationMs: 60_000,
	uploadedDurationMs: 60_000,
	status: "completed",
	segments: [],
	batches: [],
	transcript: "00:03 今晚天气晴朗。",
	summary: "讨论本次观测计划。",
	summaryRunId: null,
	progress: { completedBatches: 1, totalBatches: 1, percent: 100 },
	resultMessageId: null,
	failedStage: null,
	errorCode: null,
	relatedPeople: [person],
};

// The child has its own date but only appears in the previous day's span.
const days: MemoryDayPage = {
	items: [
		day("2026-11-22", [{ type: "entry", entry: independent }]),
		day("2026-11-21", [
			{
				type: "stay",
				stay: {
					id: parent.id,
					entry: parent,
					place: "",
					area: null,
					startsAt: parent.at,
					endsAt: parent.endsAt,
					title: parent.title,
					text: null,
					entries: [first, child],
				},
			},
		]),
	],
	nextCursor: null,
};

async function openPerson(page: Page, pageDays = days.items) {
	const card = {
		...message("recording-02", ""),
		clientNonce: `meeting-task:${recording.id}`,
		createdAt: parent.at,
		meeting: { id: recording.id, title: recording.title, status: "completed" as const },
	};
	await isolateChat(page, { items: [card] });
	await recordingTask(page, recording);
	await page.route(`**/v1/meetings/${recording.id}`, (route) => route.fulfill({ json: recording }));
	await page.route("**/v1/attachments/timetable/content", (route) =>
		route.fulfill({ contentType: "text/plain; charset=utf-8", body: "00:45." }),
	);
	const requests: string[] = [];
	let revoked = false;
	await page.route("**/v1/memory/**", (route) => {
		const { pathname, searchParams } = new URL(route.request().url());
		searchParams.sort();
		const id = pathname.split("/").at(-1);
		requests.push(`${route.request().method()} ${pathname}${searchParams.size ? `?${searchParams}` : ""}`);
		if (pathname === "/v1/memory/days") {
			const cursor = searchParams.get("cursor");
			return route.fulfill({ json: { ...days, items: pageDays.filter((d) => !cursor || d.date < cursor) } });
		}
		if (route.request().method() === "DELETE" && id === independent.id) return route.fulfill({ json: { ok: true } });
		const item = [first, child, independent].find((item) => item.id === id);
		if (!item || revoked)
			return route.fulfill({ status: 404, json: { error: { code: "not_found", message: "missing" } } });
		return route.fulfill({ json: item });
	});
	await page.goto(`/messages/${conversation.id}`);
	await page.locator(`[data-message-id="${card.id}"]`).getByRole("button").click();
	await page
		.locator("[data-item-recording]")
		.getByRole("button", { name: /查看录音笔记/ })
		.click();
	await page.getByRole("button", { name: person.name }).click();
	const pane = page.locator('[data-page-layer="side"], [data-detail-pane]').last();
	await expect(pane.getByText(child.title)).toBeVisible();
	return {
		pane,
		requests,
		revoke: () => {
			revoked = true;
		},
	};
}

const scope = `?meetingId=${recording.id}&personId=${person.id}`;
const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
for (const layout of ["desktop", "phone"] as const) {
	test.describe(layout, () => {
		test.use({
			...(layout === "phone" ? phone : { viewport: { width: 1280, height: 840 } }),
			deviceScaleFactor: 1,
			reducedMotion: "reduce",
			timezoneId: "Asia/Shanghai",
			serviceWorkers: "block",
		});

		test("follows a next-day link within a previous-day span, then opens and deletes an independent entry", async ({
			page,
		}, info) => {
			const { pane, requests } = await openPerson(page);
			await pane.getByText(first.title).click();
			await expect(pane.getByText(firstBody)).toBeVisible();
			await page.screenshot({ path: info.outputPath("first.png"), animations: "disabled", scale: "css" });
			await pane.getByRole("button", { name: child.title }).click();
			await expect(pane.getByText(childBody)).toBeVisible();
			await page.screenshot({ path: info.outputPath("child.png"), animations: "disabled", scale: "css" });
			await pane.getByRole("button", { name: independent.title }).click();
			await expect(pane.getByText(independentBody)).toBeVisible();
			await pane.getByRole("button", { name: "更多", exact: true }).click();
			await page.getByText("删除这条", { exact: true }).click();
			await pane.getByRole("button", { name: "确认删除" }).click();
			await expect(pane.getByText(childBody)).toBeVisible();
			await pane.getByRole("button", { name: "返回", exact: true }).click();
			await expect(pane.getByText(firstBody)).toBeVisible();
			expect(requests).toEqual([
				`GET /v1/memory/entries/${first.id}${scope}`,
				`GET /v1/memory/entries/${child.id}`,
				`GET /v1/memory/entries/${independent.id}`,
				`DELETE /v1/memory/entries/${independent.id}`,
				`GET /v1/memory/entries/${child.id}`,
				`GET /v1/memory/entries/${first.id}${scope}`,
			]);
		});

		test("opens a grouped child cold with its parent outside the page", async ({ page }, info) => {
			const { pane, requests } = await openPerson(page, days.items.slice(0, 1));
			await page.screenshot({ path: info.outputPath("person.png"), animations: "disabled", scale: "css" });
			await pane.getByText(child.title).click();
			await expect(pane.getByText(childBody)).toBeVisible();
			await page.screenshot({ path: info.outputPath("cold.png"), animations: "disabled", scale: "css" });
			expect(requests).toEqual([`GET /v1/memory/entries/${child.id}${scope}`]);
		});
		test("previews a same-day entry attachment and closes the reader back to chat", async ({ page }) => {
			const { pane } = await openPerson(page);
			await pane.getByText(first.title).click();
			await pane.getByRole("button", { name: "夜班车时刻表", exact: true }).click();
			await expect(pane.getByText("00:45.")).toBeVisible();
			await pane.getByRole("button", { name: layout === "phone" ? "返回" : "关闭全部", exact: true }).click();
			await expect(page.getByRole("button", { name: "查看录音笔记 · 观测记录" })).toBeVisible();
			await expect(page.getByText("00:45.")).toHaveCount(0);
		});
		test("rechecks recording scope on reopen and drops the title and body after revocation", async ({ page }, info) => {
			const { pane, requests, revoke } = await openPerson(page);
			await pane.getByText(first.title).click();
			await expect(pane.getByText(firstBody)).toBeVisible();
			await pane.getByRole("button", { name: "返回", exact: true }).click();
			await expect(pane.getByText(first.title)).toBeVisible();
			revoke();
			await pane.getByText(first.title).click();
			await expect(pane.getByText("该消息不可用")).toBeVisible();
			await expect(pane.getByText(first.title)).toHaveCount(0);
			await expect(pane.getByText(firstBody)).toHaveCount(0);
			await page.screenshot({ path: info.outputPath("revoked.png"), animations: "disabled", scale: "css" });
			expect(requests).toEqual(Array(2).fill(`GET /v1/memory/entries/${first.id}${scope}`));
		});
	});
}
