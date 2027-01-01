import { devices, expect, type Page, test } from "@playwright/test";
import type { Endpoints } from "@yonder/api-client";
import type { MeetingRecord } from "@yonder/protocol";
import { conversation, isolateChat, message, recordingTask } from "./chat-fixture.ts";

type OfflineMergeInfo = NonNullable<MeetingRecord["offlineMerge"]>;
type MergeRequest = Parameters<Endpoints["resolveOfflineMerge"]>[1];

const pairId = "pair_offline_merge_demo_01";
const primaryId = "mtg_01KOFFLINEMERGE00000000001";
const secondaryId = "mtg_01KOFFLINEMERGE00000000002";
const mergedId = "mtg_01KOFFLINEMERGE00000000003";

const baseStartedAt = 1_790_000_000_000;

const originals = [
	{
		id: primaryId,
		title: "季度评审（设备 A）",
		startedAt: baseStartedAt,
		durationMs: 12_000,
	},
	{
		id: secondaryId,
		title: "季度评审（设备 B）",
		startedAt: baseStartedAt + 1_500,
		durationMs: 11_000,
	},
] satisfies [OfflineMergeInfo["originals"][number], OfflineMergeInfo["originals"][number]];

const primaryTranscript = [
	"00:00:01.000–00:00:03.200 第1段说话人1：今天先对齐季度发布节奏。",
	"00:00:03.500–00:00:05.800 第1段说话人1：离线录音恢复后需要核对合并结果。",
].join("\n");

const secondaryTranscript = [
	"00:00:00.800–00:00:03.100 第1段说话人1：今天先对齐季度发布节奏。",
	"00:00:03.600–00:00:05.900 第1段说话人1：另一端也录下了同一段讨论。",
].join("\n");

async function setupOfflineMergeChat(page: Page, width: number, height: number) {
	await page.setViewportSize({ width, height });
	let pair: OfflineMergeInfo | undefined = { state: "review", pairId, originals };
	const actions: (MergeRequest & { meetingId: string })[] = [];
	await isolateChat(page, {
		locale: "zh-CN",
		items: [{ ...message("recording-01", ""), meeting: { id: primaryId, title: originals[0].title } }],
	});
	await page.route("**/v1/meetings/*", async (route) => {
		const id = new URL(route.request().url()).pathname.split("/").at(-1);
		const source =
			id === mergedId && pair?.mergedId === id
				? { id, title: "季度评审（合并版）", startedAt: baseStartedAt, durationMs: 12500 }
				: originals.find((item) => item.id === id);
		if (!source) return route.fulfill({ status: 404, json: { error: { code: "not_found" } } });
		const record: MeetingRecord = {
			...source,
			clientRecordingId: `local-${source.id}`,
			conversationId: conversation.id,
			sourceState: "ended",
			endedAt: source.startedAt + source.durationMs,
			uploadedDurationMs: source.durationMs,
			audioRetained: true,
			status: "completed",
			segments: [{ index: 0, durationMs: source.durationMs, byteLength: 44 + source.durationMs * 32, uploaded: true }],
			batches: [],
			progress: { completedBatches: 0, totalBatches: 0, percent: 0 },
			transcript: id === mergedId ? "" : id === primaryId ? primaryTranscript : secondaryTranscript,
			summary: null,
			summaryRunId: null,
			resultMessageId: null,
			failedStage: null,
			errorCode: null,
			...(pair ? { offlineMerge: id === mergedId ? { ...pair, canTranscribe: true } : pair } : {}),
		};
		return route.fulfill({ json: record });
	});
	await page.route("**/v1/meetings/*/offline-merge", async (route) => {
		const meetingId = new URL(route.request().url()).pathname.split("/").at(-2) ?? "";
		const body = route.request().postDataJSON() as MergeRequest;
		actions.push({ meetingId, ...body });
		pair = body.action === "merge" ? { state: "merged", pairId, originals, mergedId } : undefined;
		await route.fulfill({ json: pair ? { ok: true, mergedId } : { ok: true } });
	});

	await recordingTask(page, originals[0]);
	await page.goto("/ai");
	await page.getByRole("button", { name: `查看录音笔记 · ${originals[0].title}` }).click();
	await expect(page.locator("[data-task-chat] h2")).toHaveText(originals[0].title);
	await page
		.locator("[data-item-recording]")
		.getByRole("button", { name: /查看录音笔记/ })
		.click();
	const reader = page.locator("[data-recording-reader]:visible");
	await expect(reader).toHaveCount(1);
	await expect(reader).toBeVisible();
	if (width === 390) await expect(reader).toBeInViewport({ ratio: 0.999 });
	await expect(reader.getByRole("radio", { name: "原文" })).toBeChecked();
	await expect(
		reader.getByText("今天先对齐季度发布节奏。 离线录音恢复后需要核对合并结果。", { exact: true }),
	).toBeVisible();

	return { reader, actions };
}

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 844 },
]) {
	test.describe(`recording at ${viewport.width}px`, () => {
		if (viewport.width === 390) test.use({ userAgent: devices["iPhone 13"].userAgent, isMobile: true, hasTouch: true });
		const label = `${viewport.width}x${viewport.height}`;

		test(`offline recording merge and undo at ${label}`, async ({ page }, testInfo) => {
			const { reader, actions } = await setupOfflineMergeChat(page, viewport.width, viewport.height);

			await page.screenshot({ animations: "disabled", path: testInfo.outputPath("review.png"), scale: "css" });

			const mergeCard = reader.locator("[data-recording-merge]");
			await expect(mergeCard).toBeVisible();
			await expect(mergeCard.getByRole("button", { name: /^原录音 1/ })).toBeVisible();
			await expect(mergeCard.getByRole("button", { name: /^原录音 2/ })).toBeVisible();
			await expect(mergeCard.getByRole("button", { name: "不合并" })).toBeVisible();

			await mergeCard.getByRole("button", { name: "合并录音" }).click();
			await expect(mergeCard.getByRole("button", { name: "查看合并版" })).toBeVisible();
			await expect(mergeCard.getByRole("button", { name: "撤销合并" })).toBeVisible();
			expect(actions).toEqual([{ meetingId: primaryId, pairId, action: "merge" }]);

			await page.screenshot({ animations: "disabled", path: testInfo.outputPath("merged.png"), scale: "css" });

			await mergeCard.getByRole("button", { name: "查看合并版" }).click();
			await expect(reader.getByRole("region", { name: "合并录音" })).toBeVisible();
			await expect(reader).toHaveCount(1);
			await expect(reader.getByText("暂时没有可查看的转写原文。")).toHaveCount(0);
			await expect(mergeCard.getByRole("button", { name: "转写合并录音" })).toBeVisible();
			await expect(mergeCard.getByText(/开始转写会使用额度/)).toBeVisible();
			await page.screenshot({ animations: "disabled", path: testInfo.outputPath("merged-audio.png"), scale: "css" });
			await mergeCard.getByRole("button", { name: "撤销合并" }).click();
			const dialog = page.getByRole("dialog", { name: "撤销合并？" });
			await expect(dialog).toBeVisible();
			await dialog.getByRole("button", { name: "确认撤销" }).click();
			await expect(dialog).toBeHidden();

			await expect(reader.filter({ hasText: "离线录音恢复后需要核对合并结果。" })).toHaveCount(1);
			await expect(reader).toHaveCount(1);
			if (viewport.width === 390) await expect(reader).toBeInViewport({ ratio: 0.999 });
			await expect(reader).toContainText("离线录音恢复后需要核对合并结果。");
			await expect(mergeCard).toBeHidden();
			expect(actions).toEqual([
				{ meetingId: primaryId, pairId, action: "merge" },
				{ meetingId: mergedId, pairId, action: "undo" },
			]);
		});

		test(`offline recording merge dismiss at ${label}`, async ({ page }) => {
			const { reader, actions } = await setupOfflineMergeChat(page, viewport.width, viewport.height);

			const mergeCard = reader.locator("[data-recording-merge]");
			await expect(mergeCard).toBeVisible();
			await expect(mergeCard.getByRole("button", { name: /^原录音 1/ })).toBeVisible();
			await expect(mergeCard.getByRole("button", { name: /^原录音 2/ })).toBeVisible();

			await mergeCard.getByRole("button", { name: "不合并" }).click();
			await expect(mergeCard).toBeHidden();
			expect(actions).toEqual([{ meetingId: primaryId, pairId, action: "dismiss" }]);
		});
	});
}
