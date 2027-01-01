import assert from "node:assert/strict";
import { devices, expect, type Page, test } from "@playwright/test";
import type { Conversation, ItemDetail, MeetingRecord, Message, SendMessageRequest } from "@yonder/protocol";
import { pcm16WavHeader } from "../apps/web/src/lib/browser-meeting-wav.ts";
import { bodies, bot, conversation, isolateChat, message, openBotProfile, person } from "./chat-fixture.ts";
import { linkedReply } from "./fixtures/task-links.ts";
import { taskModels } from "./fixtures/task-models.ts";

const meetingId = "mtg_01KB0ANQFMWYK4RG97RVMFE0YF";
const newItemId = "cnv_01KB0ARAWXPFTM03DCVG0SNB2H";
const recordedAt = "2026-11-19T01:24:00.000Z";
const endedAt = "2026-11-19T01:25:00.000Z";
const recording: MeetingRecord = {
	id: meetingId,
	clientRecordingId: "item-chat-recording",
	conversationId: conversation.id,
	title: "项目同步会",
	sourceState: "ended",
	startedAt: Date.parse(recordedAt),
	endedAt: Date.parse(recordedAt) + 20_000,
	durationMs: 20_000,
	uploadedDurationMs: 20_000,
	status: "completed",
	progress: { completedBatches: 1, totalBatches: 1, percent: 100 },
	segments: [],
	batches: [],
	transcript: "00:03 发言人 1：周四前完成新版登录页的动效验收。\n00:12 发言人 2：我整理手机端的回归用例。",
	summary: "周四前完成登录页动效验收，并整理手机端回归用例。",
	summaryRunId: null,
	resultMessageId: null,
	failedStage: null,
	errorCode: null,
};
const meetingItem: ItemDetail = {
	id: meetingId,
	source: "meeting",
	title: recording.title,
	state: "completed",
	botMemberId: bot.id,
	conversationId: conversation.id,
	startedAt: recordedAt,
	endedAt,
	result: recording.summary,
	failureReason: null,
	instruction: null,
	steps: [{ kind: "internal_step_must_stay_hidden", detail: null, at: endedAt }],
	cancellable: false,
	pausable: false,
};
const meetingSession: Conversation = {
	...conversation,
	id: "cnv_01KB0BZ1VBT9GCRC19T7XB7J1X",
	isPrimary: false,
	pinned: false,
};
const newSession: Conversation = { ...conversation, id: newItemId, isPrimary: false, pinned: false };
const firstMessage = "帮我把下周的发布准备列成清单";
const firstReply = "可以。先确认上线范围，再检查回归、签名和发布顺序。";
const priorDraft = "主 Bot 的草稿";
const followUp = "这次会议定了哪一项截止时间？";
const followUpReply = "会议确定周四前完成登录页动效验收。";
const paneEvidence = process.env.YONDER_E2E_EVIDENCE_DIR;
const newItem = {
	...meetingItem,
	id: newItemId,
	source: "conversation" as const,
	title: firstMessage,
	conversationId: newSession.id,
	startedAt: "2026-11-19T02:10:00.000Z",
	endedAt: "2026-11-19T02:10:05.000Z",
	result: null,
	steps: [],
};

async function openRecordingChat(page: Page) {
	await page.getByRole("button", { name: `查看录音笔记 · ${recording.title}` }).click();
	await expect(page).toHaveURL(new RegExp(`/tasks/${meetingId}$`));
	await expect(page.locator("[data-task-chat]").getByRole("heading", { name: recording.title })).toBeVisible();
	await expect(page.locator("[data-recording-reader], [data-task-pane-reader]")).toHaveCount(0);
	return page.locator("[data-item-recording]").getByRole("button", { name: `查看录音笔记 · ${recording.title}` });
}

async function closeMeetingPane(page: Page) {
	const pane = page.locator("[data-detail-pane]");
	if (await pane.isVisible()) {
		const back = pane.getByRole("button", { name: "返回", exact: true });
		if (await back.isVisible()) await back.click();
		else await pane.getByRole("button", { name: "关闭全部", exact: true }).click();
	} else await page.getByRole("dialog").getByRole("button", { name: "返回", exact: true }).click();
	await expect(page.locator("[data-recording-reader]")).toHaveCount(0);
}

async function isolateItems(page: Page, taskOnlyRecording: boolean, withRunningMeeting = false, rich = false) {
	const meetingNotice = {
		...message("recording-notice-03", null),
		meeting: rich
			? {
					id: recording.id,
					title: recording.title,
					startedAt: recording.startedAt,
					endedAt: recording.endedAt,
					durationMs: recording.durationMs,
					photoCount: 2,
				}
			: { id: recording.id, title: recording.title },
		createdAt: endedAt,
	};
	const primaryHistory = [message("message-01", bodies.question, true), meetingNotice];
	const question = message("meeting-link-01", bodies.question, true);
	const api = await isolateChat(page, {
		items: withRunningMeeting
			? primaryHistory
			: [question, linkedReply(question, { kind: "item", id: meetingId, title: recording.title })],
	});
	const evidence = "后半部分：动效由小何负责。";
	const older = "前半部分：先交付登录页。";
	const lateBatches: MeetingRecord["batches"] = [
		{
			index: 1,
			firstSegment: 2,
			lastSegment: 3,
			startMs: 8000,
			endMs: 16000,
			state: "completed",
			text: evidence,
			errorCode: null,
		},
	];
	let detailRequests = 0;
	let meeting: MeetingRecord = rich
		? {
				...recording,
				brief: "登录页先交付",
				summary:
					"## 决定\n\n本轮先交付新版登录页，动效验收不与其他页面绑在一起。[查看依据](#batch-2)\n\n## 下一步\n\n- 小何跟进登录页动效验收。\n- 补齐手机端回归用例，覆盖进出页面和低性能设备。\n\n## 待确认\n\n[正式上线日期](#batch-99)还没有确定。\n\n![外部照片](https://external-example.invalid/photo.png)",
				photos: [
					{ clientPhotoId: "photo-2", elapsedMs: 12000, byteLength: 42 },
					{ clientPhotoId: "photo-1", elapsedMs: 4000, byteLength: 42 },
				],
				batches: lateBatches,
			}
		: withRunningMeeting
			? { ...recording, summary: null, photos: [{ clientPhotoId: "photo-1", elapsedMs: 12_000, byteLength: 42 }] }
			: taskOnlyRecording
				? { ...recording, summary: null }
				: recording;
	let legacyItem: ItemDetail = rich
		? meetingItem
		: withRunningMeeting
			? { ...meetingItem, state: "running", result: null, endedAt: null }
			: taskOnlyRecording
				? { ...meetingItem, result: recording.transcript }
				: meetingItem;
	const sessionRequests: string[] = [];
	const renames: string[] = [];
	const newRequests: SendMessageRequest[] = [];
	const followUps: SendMessageRequest[] = [];
	const histories = new Map<string, Message[]>([
		[meetingSession.id, []],
		[newSession.id, []],
	]);
	await page.route(
		(url) => url.pathname.startsWith("/v1/items"),
		async (route) => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.pathname === "/v1/items") {
				if (request.method() === "POST") {
					const input: SendMessageRequest = request.postDataJSON();
					newRequests.push(input);
					histories.set(newSession.id, [
						{
							...message("item-msg-01", input.body, true),
							conversationId: newSession.id,
							clientNonce: input.clientNonce,
							createdAt: newItem.startedAt,
						},
					]);
					return route.fulfill({ json: { item: newItem, conversation: newSession } });
				}
				return route.fulfill({
					json: {
						items: url.searchParams.has("activeSubtasks")
							? []
							: newRequests.length
								? [newItem, legacyItem]
								: [legacyItem],
						nextCursor: null,
					},
				});
			}
			for (const [item, session] of [
				[legacyItem, meetingSession],
				[newItem, newSession],
			] as const) {
				if (url.pathname === `/v1/items/${item.id}` && request.method() === "GET") return route.fulfill({ json: item });
				if (url.pathname === `/v1/items/${item.id}/session` && request.method() === "PATCH") {
					const { title } = request.postDataJSON();
					renames.push(title);
					legacyItem = { ...legacyItem, title };
					meeting = { ...meeting, topic: title };
					return route.fulfill({ json: { conversation: { ...session, title } } });
				}
				if (url.pathname === `/v1/items/${item.id}/session` && request.method() === "POST") {
					sessionRequests.push(item.id);
					return route.fulfill({ json: { conversation: session } });
				}
			}
			return route.fulfill({ status: 404, json: { error: { code: "not_found" } } });
		},
	);
	await page.route(`**/v1/meetings/${meetingId}`, (route) => {
		detailRequests++;
		return route.fulfill({ json: meeting });
	});
	const photoRequests: string[] = [];
	if (withRunningMeeting || rich)
		await page.route(`**/v1/meetings/${meetingId}/live/photos/*/content`, async (route) => {
			photoRequests.push(route.request().headers().authorization ?? "");
			await route.fulfill({ path: new URL("./fixtures/meeting-check-photo.jpg", import.meta.url).pathname });
		});
	await page.route(/\/v1\/conversations\/[^/]+\/messages(?:\?|$)/, async (route) => {
		const request = route.request();
		const [, , , id] = new URL(request.url()).pathname.split("/");
		const history = histories.get(id ?? "");
		if (!id || !history) return route.fallback();
		if (request.method() === "GET")
			return route.fulfill({ json: { items: history, nextCursor: null, hasMore: false } });
		const input: SendMessageRequest = request.postDataJSON();
		followUps.push(input);
		const user = {
			...message("follow-up-03", input.body, true),
			conversationId: id,
			clientNonce: input.clientNonce,
			createdAt: "2026-11-19T01:27:00.000Z",
		};
		const reply = {
			...message("follow-up-04", followUpReply),
			conversationId: id,
			createdAt: "2026-11-19T01:27:05.000Z",
		};
		history.push(user, reply);
		await route.fulfill({ json: { message: user, clientNonce: input.clientNonce } });
		api.create(reply);
	});
	return {
		...api,
		sessionRequests,
		newRequests,
		followUps,
		photoRequests,
		renames,
		evidence,
		older,
		detailRequests: () => detailRequests,
		updateRecordingTitle: (title: string) => {
			legacyItem = { ...legacyItem, title };
			meeting = { ...meeting, topic: title };
			const updated = { ...meetingNotice, version: 2, meeting: { ...meetingNotice.meeting, title } };
			// The server persists this message before publishing the realtime event.
			const index = primaryHistory.findIndex((entry) => entry.id === updated.id);
			primaryHistory[index] = updated;
			api.update(updated);
		},
		backfill: () => {
			meeting = {
				...meeting,
				batches: [
					{
						index: 0,
						firstSegment: 0,
						lastSegment: 1,
						startMs: 0,
						endMs: 8000,
						state: "completed",
						text: older,
						errorCode: null,
					},
					...lateBatches,
				],
			};
		},
		finishMeetingTask: () => {
			legacyItem = meetingItem;
			const result = {
				...message("meeting-result-07", recording.summary),
				conversationId: meetingSession.id,
				createdAt: "2026-11-19T01:27:10.000Z",
			};
			histories.get(meetingSession.id)?.push(result);
			api.create(result);
		},
		publishFirstReply: () => {
			const reply = {
				...message("item-msg-02", firstReply),
				conversationId: newSession.id,
				createdAt: newItem.endedAt,
			};
			histories.get(newSession.id)?.push(reply);
			api.create(reply);
		},
	};
}

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
for (const layout of ["desktop", "mobile"] as const) {
	test.describe(layout, () => {
		test.use({
			...(layout === "mobile" ? phone : { viewport: { width: 1440, height: 900 } }),
			reducedMotion: "reduce",
			timezoneId: "Asia/Singapore",
		});

		test("the original recording plays and scrubs across segments above both text tabs", async ({ page }, info) => {
			await isolateItems(page, false, true);
			const header = pcm16WavHeader(128_000);
			const segments = Array.from({ length: 4 }, (_, index) => ({
				index,
				durationMs: 4000,
				byteLength: header.length + 128_000,
				uploaded: true,
			}));
			const batches = [
				[
					"00:00:01.150–00:00:02.650 第1段说话人1：今天先过一遍登录流程。",
					"00:00:02.900–00:00:04.400 第1段说话人1：周五之前交。",
					"00:00:05.100–00:00:06.200 第1段说话人2：好，我记一下。",
				].join("\n"),
				"00:00:09.250–00:00:10.500 第2段说话人1：移动端的验证我来做。",
			].map((text, index) => ({
				index,
				firstSegment: index * 2,
				lastSegment: index * 2 + 1,
				state: "completed" as const,
				text,
				errorCode: null,
			}));
			await page.route(`**/v1/meetings/${meetingId}`, (route) =>
				route.fulfill({ json: { ...recording, segments, batches, durationMs: 16_000, uploadedDurationMs: 16_000 } }),
			);
			const cloudParts: number[] = [];
			const segmentUrl = "https://recording-media.example.test/meeting-part-2.wav";
			await page.route(`**/v1/meetings/${meetingId}/segments/*/download`, (route) => {
				expect(route.request().headers().authorization).toBe("Bearer isolated-chat-ui");
				const index = Number(new URL(route.request().url()).pathname.split("/").at(-2));
				cloudParts.push(index);
				if (index !== 2) return route.fulfill({ status: 404, json: { error: { code: "not_found" } } });
				return route.fulfill({ json: { url: segmentUrl } });
			});
			let mediaDownloads = 0;
			await page.route(segmentUrl, (route) => {
				expect(route.request().headers().authorization).toBeUndefined();
				mediaDownloads++;
				const wav = Buffer.alloc(header.length + 128_000);
				wav.set(header);
				return route.fulfill({ contentType: "audio/wav", body: wav, headers: { "access-control-allow-origin": "*" } });
			});
			await page.goto("/ai");
			const note = await openRecordingChat(page);
			await note.click();
			const reader = page.locator("[data-recording-reader]");
			const player = reader.getByRole("region", { name: "原录音" });
			const slider = player.getByRole("slider", { name: "播放进度" });
			const start = player.getByRole("button", { name: "播放已保存音频" });
			const pause = player.getByRole("button", { name: "暂停播放" });
			const notes = reader.getByRole("radio", { name: "整理稿" });
			const original = reader.getByRole("radio", { name: "原文" });
			await expect(slider).toBeVisible();
			const playerBounds = await player.boundingBox();
			const notesBounds = await notes.boundingBox();
			assert(playerBounds && notesBounds);
			expect(playerBounds.y + playerBounds.height).toBeLessThanOrEqual(notesBounds.y);
			await page.evaluate(
				({ bytes, clientId, ownerId, size }) =>
					new Promise<void>((resolve, reject) => {
						const opening = indexedDB.open("yonder-meeting-recorder", 1);
						opening.onerror = () => reject(opening.error);
						opening.onsuccess = () => {
							const db = opening.result;
							const tx = db.transaction("audio", "readwrite");
							const wav = new Uint8Array(size);
							wav.set(bytes);
							for (const index of [0, 1]) tx.objectStore("audio").put(wav, [ownerId, clientId, index]);
							tx.oncomplete = () => {
								db.close();
								resolve();
							};
							tx.onabort = () => reject(tx.error);
						};
					}),
				{
					bytes: [...header],
					clientId: recording.clientRecordingId,
					ownerId: person.id,
					size: header.length + 128_000,
				},
			);
			expect(cloudParts).toEqual([]);
			const position = async () => Number(await slider.inputValue());
			await start.click();
			await expect.poll(position).toBeGreaterThan(100);
			const bounds = await slider.boundingBox();
			assert(bounds);
			const y = Math.round(bounds.y + bounds.height / 2);
			const x = (fraction: number) => Math.round(bounds.x + bounds.width * fraction);
			if (layout === "mobile") {
				const touch = await page.context().newCDPSession(page);
				await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x(0.1), y }] });
				await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x(0.58), y }] });
				await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
				await touch.detach();
			} else {
				await page.mouse.move(x(0.1), y);
				await page.mouse.down();
				await page.mouse.move(x(0.58), y, { steps: 8 });
				await page.mouse.up();
			}
			await expect.poll(position).toBeGreaterThan(9000);
			await expect(pause).toBeVisible();
			await expect(pause).not.toHaveAttribute("aria-busy", "true");
			await pause.click();
			const pausedAt = await slider.inputValue();
			await original.click();
			await expect(original).toBeChecked();
			await expect(slider).toHaveValue(pausedAt);
			await expect(reader.locator(".recording-reader-paragraph")).toHaveCount(3);
			await expect(reader.getByText("第 1 段 · 说话人 1", { exact: true })).toBeVisible();
			await expect(reader.getByText("第 2 段 · 说话人 1", { exact: true })).toBeVisible();
			const partsBeforeSeek = cloudParts.length;
			await reader.getByRole("button", { name: "跳到录音的 00:01" }).click();
			await expect(slider).toHaveValue("1150");
			await expect(start).toBeVisible();
			expect(cloudParts).toHaveLength(partsBeforeSeek);
			await reader.screenshot({
				path: paneEvidence ? `${paneEvidence}/recording-transcript-${layout}.png` : info.outputPath("transcript.png"),
				animations: "disabled",
				scale: "css",
			});
			await notes.click();
			await expect(notes).toBeChecked();
			await expect(slider).toHaveValue("1150");
			await reader.screenshot({
				path: paneEvidence ? `${paneEvidence}/recording-player-${layout}.png` : info.outputPath("recording-player.png"),
				animations: "disabled",
				scale: "css",
			});

			await slider.press("End");
			await expect(slider).toHaveValue("16000");
			await slider.press("ArrowLeft");
			await start.click();
			await expect(player.getByRole("status")).toContainText("请在录制设备上播放");
			expect(cloudParts).toContain(2);
			expect(cloudParts).toContain(3);
			expect(cloudParts).not.toContain(0);
			expect(cloudParts).not.toContain(1);
			expect(mediaDownloads).toBe(1);
			if (layout === "desktop") {
				await page.setViewportSize({ width: 1024, height: 760 });
				await expect(slider).toBeVisible();
				expect(await player.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
				if (paneEvidence)
					await page.screenshot({ path: `${paneEvidence}/recording-player-narrow.png`, animations: "disabled" });
			}
		});

		test("a referenced task shows its result and original resource links and returns to chat", async ({ page }) => {
			const detail: ItemDetail = {
				...newItem,
				result: "签名、上线范围与回归用例已汇总。",
				files: ["/notes/发布清单.md"],
			};
			await isolateChat(page, {
				items: [
					{ ...message("task-pane-03", ""), meeting: { id: recording.id, title: recording.title } },
					{ ...message("task-pane-04", ""), taskSession: { id: detail.id, title: detail.title } },
				],
			});

			for (const item of [meetingItem, detail]) {
				await page.route(`**/v1/items/${item.id}`, (route) => route.fulfill({ json: item }));
				await page.route(`**/v1/items/${item.id}/session`, (route) =>
					route.fulfill({
						json: { conversation: { ...conversation, id: item.id, isPrimary: false, title: item.title } },
					}),
				);
				await page.route(`**/v1/conversations/${item.id}/messages**`, (route) =>
					route.fulfill({ json: { items: [], nextCursor: null, hasMore: false } }),
				);
			}
			await page.route(`**/v1/meetings/${recording.id}`, (route) => route.fulfill({ json: recording }));
			await page.goto("/ai");
			if (layout === "desktop") {
				await openBotProfile(page);
				await expect(
					page.locator("[data-detail-pane]").getByRole("region", { name: "基本资料", exact: true }),
				).toBeVisible();
				await page.getByRole("button", { name: "助理状态", exact: true }).click();
				await expect(
					page.locator("[data-detail-pane]").getByRole("region", { name: "基本资料", exact: true }),
				).toBeVisible();
				await page.keyboard.press("Escape");
				await expect(page.getByRole("button", { name: "助理状态", exact: true })).toBeFocused();
				const note = await openRecordingChat(page);
				await note.click();
				await expect(page.locator("[data-recording-reader]")).toContainText(recording.summary ?? "");
				await closeMeetingPane(page);
				await page.goBack();
				await expect(page).toHaveURL(/\/ai$/);
			}
			await page.getByRole("button", { name: `打开任务 · ${detail.title}` }).click();
			await expect(page).toHaveURL(`/tasks/${detail.id}`);
			const header = page.locator("[data-task-chat]");
			await expect(header.getByRole("heading", { name: detail.title })).toBeVisible();
			await expect(page.getByText(detail.result ?? "", { exact: true })).toBeVisible();
			await expect(
				page.locator("[data-recording-reader], [data-task-pane-reader], [data-item-details-toggle]"),
			).toHaveCount(0);
			await expect(page.getByRole("link", { name: "发布清单.md" })).toHaveAttribute("href", /^\/memory\/files\//);
			await expect(page.getByRole("link", { name: "打开完整任务" })).toHaveCount(0);
			if (paneEvidence)
				await page.screenshot({ path: `${paneEvidence}/chat-task-reference-${layout}.png`, animations: "disabled" });
			await page.goBack();
			await expect(page).toHaveURL(/\/ai$/);
			await expect(page.getByRole("button", { name: `打开任务 · ${detail.title}` })).toBeVisible();
		});

		test("a recording item opens its transcript and keeps the follow-up in the item", async ({ page }, info) => {
			const api = await isolateItems(page, layout === "mobile");
			await page.goto("/ai");
			await page.getByText("可以打开详情查看。").click({ button: "right" });
			await page.getByRole("menuitem", { name: "查看事项", exact: true }).click();
			await expect(page).toHaveURL(new RegExp(`/tasks/${meetingId}$`));
			const header = page.locator("[data-task-chat]");
			const title = header.getByRole("heading", { name: recording.title });
			await expect(title).toBeVisible();
			await expect(header).toContainText("已完成");
			const time = header.locator("time");
			await expect(time).toHaveAttribute("datetime", endedAt);
			await expect(time).toContainText(/2026年11月19日.*09:25/);
			const identity = page.locator("[data-frame-header] [data-chat-agent-title]");
			const portrait = identity.locator("[data-chat-agent-avatar] [data-bot-action]");
			await expect(portrait).toBeVisible();
			await expect(identity.locator("[data-bot-display-name]")).toHaveText(bot.displayName);
			await expect(identity.locator("[data-chat-agent-name]")).toBeInViewport();
			const [avatarBox, nameBox, titleBox, timeBox] = await Promise.all([
				identity.locator("[data-chat-agent-avatar]").boundingBox(),
				identity.locator("[data-chat-agent-name]").boundingBox(),
				title.boundingBox(),
				time.boundingBox(),
			]);
			assert(avatarBox && nameBox && titleBox && timeBox);
			expect(avatarBox.x + avatarBox.width).toBeLessThanOrEqual(nameBox.x);
			expect(titleBox.y).toBeGreaterThanOrEqual(avatarBox.y + avatarBox.height);
			expect(timeBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
			expect(
				await time.evaluate(
					(node) => node.parentElement && node.parentElement.scrollWidth <= node.parentElement.clientWidth,
				),
			).toBe(true);
			await expect(page.getByText("internal_step_must_stay_hidden")).toHaveCount(0);
			const input = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
			await expect(input).toBeEditable();
			const card = page.locator("[data-item-recording]");
			await expect(page.getByRole("heading", { name: recording.title, exact: true })).toBeVisible();
			await expect(card.getByRole("button", { name: `查看录音笔记 · ${recording.title}` })).toBeVisible();
			await expect(card.getByText(recording.title, { exact: true })).toHaveCount(0);
			await expect(card.getByText("09:24", { exact: true })).toBeVisible();
			await expect(card.getByText(/^.+ · 20秒$/)).toBeVisible();
			await expect(card.getByText(recording.transcript, { exact: true })).toHaveCount(0);
			await page.screenshot({ path: info.outputPath(`recording-${layout}.png`), animations: "disabled", scale: "css" });
			await card.getByRole("button", { name: `查看录音笔记 · ${recording.title}` }).click();
			const reader = page.locator("[data-recording-reader]");
			if (layout === "mobile") await expect(reader.getByRole("radio", { name: "整理稿" })).toBeDisabled();
			else await reader.getByRole("radio", { name: "原文" }).click();
			await expect(reader.getByRole("radio", { name: "原文" })).toBeChecked();
			for (const line of recording.transcript.split("\n"))
				await expect(reader.getByText(line, { exact: true })).toBeVisible();
			await expect(page.getByRole("link", { name: "打开完整任务" })).toHaveCount(0);
			if (paneEvidence)
				await page.screenshot({
					path: `${paneEvidence}/same-task-action-hidden-${layout}.png`,
					animations: "disabled",
				});
			await page.screenshot({
				path: info.outputPath(`recording-expanded-${layout}.png`),
				animations: "disabled",
				scale: "css",
			});
			await closeMeetingPane(page);

			await input.fill(followUp);
			await input.press("Enter");
			await expect(page.getByRole("log").getByText(followUp, { exact: true })).toBeVisible();
			await expect(page.getByRole("log").getByText(followUpReply, { exact: true })).toBeVisible();
			await expect(page).toHaveURL(new RegExp(`/tasks/${meetingId}$`));
			expect(api.followUps).toEqual([expect.objectContaining({ body: followUp, type: "text" })]);
			await page.reload();
			await expect(page.getByRole("log").getByText(followUpReply, { exact: true })).toBeVisible();
			expect(api.sessionRequests).toContain(meetingId);
			await page.goto("/ai");
			await expect(page.getByRole("log").getByText(bodies.question, { exact: true })).toBeVisible();
			await expect(page.getByText(followUp, { exact: true })).toHaveCount(0);
			expect(api.sent).toEqual([]);
		});

		test("a new model title refreshes the open recording top card and the same entry in history", async ({ page }) => {
			const api = await isolateItems(page, true, true, true);
			await page.goto("/ai");
			await openRecordingChat(page);
			const card = page.locator("[data-item-recording]");
			await expect(page.getByRole("heading", { name: recording.title, exact: true })).toBeVisible();
			await expect(card.getByRole("button", { name: `查看录音笔记 · ${recording.title}` })).toBeVisible();
			await expect(card.getByText(recording.title, { exact: true })).toHaveCount(0);
			await expect.poll(api.connected).toBeTruthy();
			const title = "新版登录页评审";
			api.updateRecordingTitle(title);
			await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
			await expect(card.getByRole("button", { name: `查看录音笔记 · ${title}` })).toBeVisible();
			await expect(card.getByText(title, { exact: true })).toHaveCount(0);
			await expect(card.getByText("登录页先交付", { exact: true })).toBeVisible();
			await page.goBack();
			await expect(page).toHaveURL(/\/ai$/);
			await expect(page.locator("[data-recording-reader]")).toHaveCount(0);
			const entry = page.getByRole("button", { name: `查看录音笔记 · ${title}` });
			await expect(entry.getByText(title, { exact: true })).toBeVisible();
			await page.reload();
			await expect(entry.getByText(title, { exact: true })).toBeVisible();
		});

		test("a main Bot recording card opens a running independent task", async ({ page }, info) => {
			const api = await isolateItems(page, true, true);
			await page.goto("/ai");
			const entry = page.getByRole("button", { name: `查看录音笔记 · ${recording.title}` });
			await expect(entry).toBeVisible();
			await page.screenshot({
				path: info.outputPath(`recording-task-entry-${layout}.png`),
				animations: "disabled",
				scale: "css",
			});
			const note = await openRecordingChat(page);
			await note.click();
			const reader = page.locator("[data-recording-reader]");
			await expect(reader.getByRole("radio", { name: "原文" })).toBeChecked();
			if (paneEvidence)
				await page.screenshot({ path: `${paneEvidence}/chat-meeting-pane-${layout}.png`, animations: "disabled" });
			await closeMeetingPane(page);
			await expect(page).toHaveURL(new RegExp(`/tasks/${meetingId}$`));
			const header = page.locator("[data-task-chat]");
			await expect(header).toContainText("进行中");
			const input = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
			await input.fill(followUp);
			await input.press("Enter");
			const log = page.getByRole("log");
			await expect(log.getByText(followUpReply, { exact: true })).toBeVisible();
			expect(api.sent).toEqual([]);
			expect(api.followUps).toEqual([expect.objectContaining({ body: followUp })]);
			await page.screenshot({
				path: info.outputPath(`recording-task-running-${layout}.png`),
				animations: "disabled",
				scale: "css",
			});
			api.finishMeetingTask();
			await expect(log.getByText(recording.summary ?? "", { exact: true })).toBeVisible();
			await expect(header).toContainText("已完成");
			await page.getByRole("button", { name: "00:00:12 的照片" }).click();
			await expect(page.getByRole("img", { name: "00:00:12 的照片" })).toBeVisible();
			expect(api.photoRequests.length).toBeGreaterThan(0);
			expect(new Set(api.photoRequests)).toEqual(new Set(["Bearer isolated-chat-ui"]));
			await page.screenshot({
				path: info.outputPath(`recording-task-delivery-${layout}.png`),
				animations: "disabled",
				scale: "css",
			});
		});

		test("long recording notes without a brief are readable and expandable inside the assistant bubble", async ({
			page,
		}, info) => {
			await isolateItems(page, false, true, true);
			const evidence = "动效由小何负责。";
			const summary = [
				"## 本周决定",
				"周四先交付登录页。[谁负责动效](#batch-2) [未收录](#batch-99)",
				...Array.from(
					{ length: 16 },
					(_, index) => `第 ${index + 1} 项验收，核对登录成功、加载、失败三种状态和弱网切换。`,
				),
				'```svg\n<svg viewBox="0 0 100 20"><rect width="80" height="12" fill="#888" /></svg>\n```',
				"等待回归结果后确定正式上线时间。",
			].join("\n\n");
			await page.route(`**/v1/meetings/${meetingId}`, (route) =>
				route.fulfill({
					json: {
						...recording,
						summary,
						batches: [
							{ index: 1, firstSegment: 2, lastSegment: 3, state: "completed", text: evidence, errorCode: null },
						],
					},
				}),
			);
			await page.goto("/ai");
			await openRecordingChat(page);
			const card = page.locator('[data-message-sender="other"] .message-bubble [data-item-recording]');
			await expect(card.getByRole("heading", { name: "本周决定" })).toBeInViewport();
			await expect(card.locator("[data-long-message-collapsed]")).toHaveCount(1);
			await expect(card.getByText(evidence)).toHaveCount(0);
			await expect(card.getByRole("button", { name: "未收录" })).toHaveCount(0);
			await page.screenshot({ path: info.outputPath("inline-report.png"), animations: "disabled", scale: "css" });
			const toggle = card.locator("[data-long-message-control] button");
			await toggle.click();
			await expect(toggle).toHaveAttribute("aria-expanded", "true");
			await expect(card.getByRole("img", { name: "整理稿图表" })).toBeVisible();
			await card.getByText("等待回归结果后确定正式上线时间。").scrollIntoViewIfNeeded();
			await expect(page.locator("[data-recording-reader]")).toHaveCount(0);
			await toggle.click();
			await expect(toggle).toHaveAttribute("aria-expanded", "false");
			await card.getByRole("button", { name: "谁负责动效" }).click();
			const source = page.locator('[data-recording-reader] [data-recording-source="batch-2"]');
			await expect(source).toBeFocused();
			await expect(source).toContainText(evidence);
			await closeMeetingPane(page);
			await expect(page).toHaveURL(new RegExp(`/tasks/${meetingId}$`));
			await expect(card.getByRole("heading", { name: "本周决定" })).toBeVisible();
			await toggle.click();
			const input = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
			await input.fill(followUp);
			await input.press("Enter");
			const latest = page.getByRole("log").getByText(followUpReply, { exact: true });
			await expect(latest).toBeInViewport();
			await page.reload();
			await expect(card.getByRole("heading", { name: "本周决定" })).toBeAttached();
			await expect(latest).toBeInViewport();
		});

		test("archived notes show private ordered media and stable batch citations after backfill", async ({
			page,
		}, info) => {
			const api = await isolateItems(page, false, true, true);
			const externalRequests: string[] = [];
			await page.route("https://external-example.invalid/**", (route) => {
				externalRequests.push(route.request().url());
				return route.abort();
			});
			await page.goto("/ai");
			const entry = page.getByRole("button", { name: `查看录音笔记 · ${recording.title}` });
			await expect(entry.getByText(recording.title, { exact: true })).toBeVisible();
			await expect(entry).toHaveAccessibleDescription(/^.+ · 20秒$/);
			expect(api.detailRequests()).toBe(0);
			const note = await openRecordingChat(page);
			await note.click();
			const reader = page.locator("[data-recording-reader]");
			await expect(reader.getByRole("heading", { name: "决定" })).toBeVisible();
			await expect(reader.getByText("正式上线日期")).toBeVisible();
			await expect(reader.getByRole("button", { name: "正式上线日期" })).toHaveCount(0);
			await expect(reader.locator("script")).toHaveCount(0);
			await page.screenshot({
				path: paneEvidence
					? `${paneEvidence}/chat-meeting-summary-${layout}.png`
					: info.outputPath("archive-notes.png"),
				animations: "disabled",
				scale: "css",
			});
			await reader.getByRole("button", { name: "查看依据" }).click();
			await expect(page).toHaveURL(new RegExp(`/tasks/${meetingId}$`));
			await expect(reader.getByRole("radio", { name: "原文" })).toBeChecked();
			await expect(reader.locator('[data-recording-source="batch-2"]')).toBeFocused();
			await expect(reader.locator('[data-recording-source="batch-2"]')).toContainText(api.evidence);
			expect(externalRequests).toEqual([]);
			await expect(page.getByRole("link", { name: "打开完整任务" })).toHaveCount(0);
			await closeMeetingPane(page);
			await expect(page).toHaveURL(new RegExp(`/tasks/${meetingId}$`));
			await expect(reader).toHaveCount(0);
			const card = page.locator("[data-item-recording]");
			await expect(card).toContainText("登录页先交付");
			await card.getByRole("button", { name: "展开全文" }).click();
			await expect(card.getByRole("heading", { name: "决定" })).toBeVisible();
			await expect(card.getByText("登录页先交付", { exact: true })).toHaveCount(0);
			await expect(card.getByRole("button", { name: "正式上线日期" })).toHaveCount(0);
			await expect(page.locator("[data-recording-reader]")).toHaveCount(0);
			await card.getByRole("button", { name: "收起" }).click();
			await expect(card.getByText("登录页先交付", { exact: true })).toBeVisible();
			expect(externalRequests).toEqual([]);
			await expect(page.getByRole("heading", { name: recording.title, exact: true })).toBeVisible();
			await expect(card.getByRole("button", { name: `查看录音笔记 · ${recording.title}` })).toBeVisible();
			await expect(card.getByText(recording.title, { exact: true })).toHaveCount(0);
			await expect(card.getByText("09:24", { exact: true })).toBeVisible();
			await expect(card.getByText(/^.+ · 20秒$/)).toBeVisible();
			await expect(card.locator("[data-recording-photos] button")).toHaveCount(2);
			await expect(card.locator("[data-recording-photos] button").first()).toHaveAccessibleName("00:00:04 的照片");
			await expect(card.locator("[data-recording-photos] img")).toHaveCount(2);
			await page.screenshot({ path: info.outputPath("archive-card.png"), animations: "disabled", scale: "css" });
			await card.getByRole("button", { name: `查看录音笔记 · ${recording.title}` }).click();
			await expect(reader.getByRole("radio", { name: "整理稿" })).toBeChecked();
			if (layout !== "mobile") {
				await expect(reader).toBeVisible();
				await page.goBack();
				await expect(page).toHaveURL(new RegExp(`/tasks/${meetingId}$`));
				await expect(reader).toHaveCount(0);
				await page.goBack();
				await expect(page).toHaveURL(/\/ai$/);
				await expect(entry).toBeVisible();
				await expect(reader).toHaveCount(0);
				await page.goForward();
				await expect(page).toHaveURL(new RegExp(`/tasks/${meetingId}$`));
				await expect(reader).toHaveCount(0);
			} else {
				await closeMeetingPane(page);
			}
			await page.goto(`/tasks/${meetingId}?recording=original&source=batch-2`);
			await expect(reader.locator("#batch-2")).toBeFocused();
			const anchored = reader.locator("#batch-2");
			await expect(anchored).toBeFocused();
			await expect(anchored).toContainText(api.evidence);
			api.backfill();
			await page.reload();
			await expect(anchored).toBeFocused();
			await expect(reader.locator("#batch-0")).toContainText(api.older);
			await expect(anchored).toContainText(api.evidence);
			expect(await reader.locator(".recording-reader-entry").evaluateAll((nodes) => nodes.map((n) => n.id))).toEqual([
				"batch-0",
				"photo-photo-1",
				"batch-2",
				"photo-photo-2",
			]);
			await reader.locator("#photo-photo-1").getByRole("button", { name: "下一张照片" }).click();
			await expect(reader.locator("#photo-photo-2")).toBeFocused();
			await expect(reader.getByRole("img", { name: "00:00:12 的照片" })).toBeVisible();
			expect(new Set(api.photoRequests)).toEqual(new Set(["Bearer isolated-chat-ui"]));
			await page.screenshot({ path: info.outputPath("archive-original.png"), animations: "disabled", scale: "css" });
			await reader.getByRole("button", { name: "关闭", exact: true }).click();
			await expect(reader).toHaveCount(0);
			await page.getByRole("button", { name: "重命名事项" }).click();
			await page.getByRole("textbox", { name: "重命名事项" }).fill("  登录页  交付确认  ");
			await page.getByRole("button", { name: "保存", exact: true }).click();
			await expect(page.getByRole("heading", { name: "登录页 交付确认" })).toBeVisible();
			await expect(card.getByText("登录页 交付确认", { exact: true })).toHaveCount(0);
			await expect(card.getByRole("button", { name: "查看录音笔记 · 登录页 交付确认", exact: true })).toBeVisible();
			expect(api.renames).toEqual(["登录页 交付确认"]);
		});

		test("a selected model and effort apply to the first turn of a new item", async ({ page }) => {
			const api = await isolateItems(page, false);
			await taskModels(page);
			await page.goto("/tasks/new");
			await page.getByRole("button", { name: /^模型 / }).click();
			await expect(page.getByRole("menuitemradio", { name: /DeepSeek|GLM/ })).toHaveCount(0);
			await page.getByRole("menuitemradio", { name: "Test Reasoner" }).click();
			await page.getByRole("button", { name: /^思考强度/ }).click();
			await page.getByRole("menuitemradio", { name: "高", exact: true }).click();
			const input = page.getByRole("textbox").last();
			await input.fill(firstMessage);
			await input.press("Enter");
			await expect(page).toHaveURL(new RegExp(`/tasks/${newItemId}$`));
			expect(api.newRequests).toMatchObject([{ body: firstMessage, modelChoice: "mdl_selected", effort: "high" }]);
		});

		test("adding an item opens a fresh composer and saves the first message under Tasks", async ({ page }, info) => {
			const api = await isolateItems(page, false);
			await page.goto("/ai");
			await page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ }).fill(priorDraft);
			await page.goto("/tasks/new");
			await expect(page).toHaveURL(/\/tasks\/new$/);
			await expect(page.getByRole("heading", { name: "新事项", exact: true })).toBeVisible();
			const input = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
			await expect(input).toBeEditable();
			await expect(input).toBeInViewport({ ratio: 1 });
			// Empty composers have had no native placeholder since 2026-12-06: the accessible name
			// (recipient) is the label, and an empty draft exposes no placeholder attribute.
			if (layout === "desktop") await expect(input).not.toHaveAttribute("placeholder");
			await expect(input).toHaveValue("");
			await expect(page.getByText(bodies.question, { exact: true })).toHaveCount(0);
			expect(api.newRequests).toEqual([]);
			await page.screenshot({ path: info.outputPath(`new-item-${layout}.png`), animations: "disabled", scale: "css" });
			await expect(
				page.getByRole("button", { name: /帮我准备即将参加的会议|帮我做一份市场调研|帮我准备旅行行李清单/ }),
			).toHaveCount(0);

			await input.fill(firstMessage);
			await input.press("Enter");
			await expect(page).toHaveURL(new RegExp(`/tasks/${newItemId}$`));
			await expect(page.getByRole("log").getByText(firstMessage, { exact: true })).toBeVisible();
			expect(api.sessionRequests).toEqual([]);
			await expect(page.getByRole("log").getByText(firstReply, { exact: true })).toHaveCount(0);
			api.publishFirstReply();
			await expect(page.getByRole("log").getByText(firstReply, { exact: true })).toBeVisible();
			expect(api.newRequests).toEqual([
				expect.objectContaining({ body: firstMessage, type: "text", clientNonce: expect.any(String) }),
			]);
			expect(api.newRequests[0]).not.toHaveProperty("modelChoice");
			expect(api.newRequests[0]).not.toHaveProperty("effort");
			await page.screenshot({
				path: info.outputPath(`item-conversation-${layout}.png`),
				animations: "disabled",
				scale: "css",
			});
			await page.reload();
			await expect(page.getByRole("heading", { name: firstMessage })).toBeVisible();
			await expect(page.getByRole("log").getByText(firstReply, { exact: true })).toBeVisible();
			await expect(page.getByText("还没有结果")).toHaveCount(0);
			await page.goto("/ai");
			await expect(page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ })).toHaveValue(priorDraft);
			await expect(page.getByText(firstMessage, { exact: true })).toHaveCount(0);
			expect(api.sent).toEqual([]);
		});
	});
}
