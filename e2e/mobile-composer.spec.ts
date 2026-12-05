import { resolve } from "node:path";
import { devices, expect, type Locator, type Page, type Request, test } from "@playwright/test";
import type { Attachment, SendMessageRequest } from "@yonder/protocol";
import { conversation, isolateChat, message, person } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
const sample = resolve("e2e/fixtures/attachment-preview/audio.wav");
test.use({
	...phone,
	reducedMotion: "reduce",
	launchOptions: {
		args: [
			"--use-fake-device-for-media-stream",
			"--use-fake-ui-for-media-stream",
			`--use-file-for-fake-audio-capture=${sample}`,
		],
	},
});

const words = "请把这一段语音记下来";
const holdActions = "松手发语音 · 上滑或左滑取消 · 右滑转文字";
const friend = {
	...conversation,
	id: "chat-with-friend",
	isPrimary: false,
	pinned: false,
	members: [
		{
			memberId: person.id,
			kind: "person" as const,
			handle: person.handle,
			displayName: person.displayName,
			avatarUrl: null,
		},
		{ memberId: "chat-friend", kind: "person" as const, handle: "friend", displayName: "验收好友", avatarUrl: null },
	],
};

async function speechWire(page: Page) {
	await isolateChat(page, { items: [] });
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, friend] } }));
	const recognized: Buffer[] = [];
	const uploaded = new Map<string, { attachment: Attachment; bytes: Buffer }>();
	const sent: { path: string; body: SendMessageRequest }[] = [];
	await page.route("**/v1/audio/transcriptions", async (route) => {
		recognized.push((await wav(route.request())).bytes);
		await route.fulfill({ json: { text: words } });
	});
	await page.route("**/v1/attachments", async (route) => {
		const { bytes, name } = await wav(route.request());
		const attachment: Attachment = {
			id: `voice-${uploaded.size + 1}`,
			kind: "audio",
			name,
			mimeType: "audio/wav",
			size: bytes.length,
		};
		uploaded.set(attachment.id, { attachment, bytes });
		await route.fulfill({ json: attachment });
	});
	await page.route("**/v1/attachments/*/content", async (route) => {
		const id = new URL(route.request().url()).pathname.split("/").at(-2) ?? "";
		const file = uploaded.get(id);
		if (!file) throw new Error(`Missing uploaded audio ${id}`);
		await route.fulfill({ body: file.bytes, contentType: file.attachment.mimeType });
	});
	await page.route("**/v1/conversations/*/messages", async (route) => {
		const request = route.request();
		if (request.method() !== "POST") return route.fallback();
		const path = new URL(request.url()).pathname;
		const body = request.postDataJSON() as SendMessageRequest;
		const items = (body.attachmentIds ?? []).map((id) => {
			const file = uploaded.get(id);
			if (!file) throw new Error(`Unknown attachment ${id}`);
			return file.attachment;
		});
		sent.push({ path, body });
		await route.fulfill({
			json: {
				message: {
					...message(`sent-${sent.length + 10}`, body.body || null, true),
					conversationId: path.split("/").at(-2),
					attachments: items,
					clientNonce: body.clientNonce,
					voice: body.voice?.transcribe ? { durationMs: body.voice.durationMs, transcription: "pending" } : body.voice,
				},
				clientNonce: body.clientNonce,
			},
		});
	});
	return { recognized, uploaded, sent };
}

async function wav(request: Request) {
	const body = request.postDataBuffer();
	const type = request.headers()["content-type"];
	if (!body || !type) throw new Error("Voice request did not have a multipart body");
	const form = await new globalThis.Request(request.url(), {
		method: "POST",
		headers: { "content-type": type },
		body: new Uint8Array(body),
	}).formData();
	const file = form.get("file");
	if (!(file instanceof File)) throw new Error("Voice request did not contain a file");
	const bytes = Buffer.from(await file.arrayBuffer());
	expect(file.type).toBe("audio/wav");
	expect(bytes.toString("ascii", 0, 12)).toMatch(/^RIFF.{4}WAVE$/s);
	expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8);
	expect(bytes.readUInt16LE(20)).toBe(1);
	expect(bytes.readUInt16LE(22)).toBe(1);
	expect(bytes.readUInt32LE(24)).toBe(16_000);
	expect(bytes.readUInt16LE(34)).toBe(16);
	expect(bytes.length).toBeGreaterThan(44 + 16_000 * 2 * 0.15);
	expect(bytes.subarray(44).some((byte) => byte !== 0)).toBe(true);
	return { bytes, name: file.name };
}

async function mockVoicePreview(page: Page, finalText?: string, replayAfterDisconnect = false) {
	let pcmBytes = 0;
	let sessions = 0;
	await page.routeWebSocket(
		(url) => url.pathname === "/v1/audio/transcriptions/realtime",
		(socket) => {
			const attempt = ++sessions;
			let sessionId: string;
			socket.onMessage((message) => {
				if (typeof message !== "string") {
					pcmBytes += message.length;
					return;
				}
				const event = JSON.parse(message);
				if (event.type === "finish" && finalText) {
					if (replayAfterDisconnect && attempt === 1) {
						socket.close({ code: 1011 });
						return;
					}
					socket.send(JSON.stringify({ type: "transcript", sessionId, sentenceId: 1, text: finalText, final: true }));
					socket.send(JSON.stringify({ type: "done", sessionId }));
					return;
				}
				if (event.type !== "start") return;
				sessionId = event.sessionId;
				socket.send(JSON.stringify({ type: "ready", sessionId }));
				socket.send(
					JSON.stringify({
						type: "transcript",
						sessionId,
						sentenceId: 1,
						text: words,
					}),
				);
			});
		},
	);
	return () => pcmBytes;
}

async function holdTouch(page: Page, target: Locator) {
	const box = await target.boundingBox();
	if (!box) throw new Error("Press-to-talk button is outside the screen");
	const session = await page.context().newCDPSession(page);
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2;
	await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
	return {
		move: (dx: number, dy: number) =>
			session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx, y: y + dy }] }),
		release: async (type: "touchEnd" | "touchCancel" = "touchEnd") => {
			await session.send("Input.dispatchTouchEvent", { type, touchPoints: [] });
			await session.detach();
		},
	};
}

async function pressToTalk(page: Page, button: Locator, hint = holdActions) {
	await expect(button).toBeEnabled();
	const press = await holdTouch(page, button);
	await expect(page.locator(".composer-recording-label")).toHaveText(hint, { timeout: 15_000 });
	return press;
}

test("a slow microphone shows the pressed effect immediately and late capture cannot send", async ({ page }, info) => {
	await page.addInitScript(() => {
		const getMicrophone = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
		let attempts = 0;
		navigator.mediaDevices.getUserMedia = async (constraints) => {
			const attempt = String(++attempts);
			document.body.dataset.pendingMicrophone = attempt;
			await new Promise<void>((resolve) =>
				window.addEventListener("test:microphone-ready", () => resolve(), { once: true }),
			);
			const stream = await getMicrophone(constraints);
			const track = stream.getAudioTracks()[0];
			if (!track) throw new Error("Expected a microphone track");
			const stop = track.stop.bind(track);
			track.stop = () => {
				stop();
				document.body.dataset.stoppedMicrophone = attempt;
			};
			return stream;
		};
	});
	const wire = await speechWire(page);
	const capturedBytes = await mockVoicePreview(page);
	await page.goto("/messages/main");
	await page.getByRole("button", { name: "语音输入", exact: true }).tap();
	const hold = page.getByRole("button", { name: "按住说话", exact: true });
	const overlay = page.locator(".composer-recording");
	const body = page.locator("body");
	for (const attempt of ["1", "2"]) {
		const press = await pressToTalk(page, hold, "正在启动录音…");
		await expect(hold).toHaveText("按住说话");
		await expect(body).toHaveAttribute("data-pending-microphone", attempt);
		await expect(overlay).toBeVisible();
		if (attempt === "1") {
			await page.screenshot({ path: info.outputPath("06-voice-starting.png"), scale: "css" });
			await press.release();
		} else {
			await page.evaluate(() => {
				Object.defineProperty(document, "hidden", { configurable: true, value: true });
				document.dispatchEvent(new Event("visibilitychange"));
				Reflect.deleteProperty(document, "hidden");
			});
			await press.release();
		}
		await expect(overlay).toHaveCount(0);
		await page.evaluate(() => window.dispatchEvent(new Event("test:microphone-ready")));
		await expect(body).toHaveAttribute("data-stopped-microphone", attempt);
	}
	expect(wire.sent).toEqual([]);
	expect(wire.uploaded.size).toBe(0);
	expect(wire.recognized).toEqual([]);
	expect(capturedBytes()).toBe(0);
	const press = await pressToTalk(page, hold, "正在启动录音…");
	await expect(body).toHaveAttribute("data-pending-microphone", "3");
	await page.evaluate(() => window.dispatchEvent(new Event("test:microphone-ready")));
	await expect(overlay.locator(".composer-recording-label")).toHaveText(holdActions);
	// The recording label appears before the audio thread delivers samples.
	await expect.poll(capturedBytes).toBeGreaterThan(16_000 * 2 * 0.15);
	expect(wire.sent).toEqual([]);
	await press.release();
	await expect
		.poll(() => wire.sent)
		.toMatchObject([
			{
				path: `/v1/conversations/${conversation.id}/messages`,
				body: { body: "", voice: { durationMs: expect.any(Number), transcribe: true } },
			},
		]);
	await expect(page.getByRole("button", { name: /^播放语音/ })).toBeVisible();
});

test("recording feedback stays by the composer and follows reversible gestures", async ({ page }, info) => {
	await page.emulateMedia({ reducedMotion: "no-preference" });
	const wire = await speechWire(page);
	await page.goto("/messages/main");
	const composer = page.locator(".composer-box");
	await composer.getByRole("button", { name: "语音输入", exact: true }).tap();
	const hold = composer.getByRole("button", { name: "按住说话", exact: true });
	const status = composer.locator(".composer-recording");
	const label = status.locator(".composer-recording-label");
	const initial = await composer.boundingBox();
	if (!initial) throw new Error("Mobile composer is missing");

	const recording = await pressToTalk(page, hold);
	await expect(hold).toHaveAttribute("data-held", "true");
	await expect(status.locator(".composer-voice-duration")).toHaveText(/^\d+:\d{2}$/);
	await expect(status).toHaveCSS("position", "absolute");
	await expect(status).toHaveCSS("pointer-events", "none");
	await expect(composer).toHaveCSS("opacity", "1");
	const feedback = await status.boundingBox();
	if (!feedback) throw new Error("Recording feedback is missing");
	expect(feedback.y + feedback.height).toBeLessThan(initial.y);
	expect(feedback.width).toBeLessThanOrEqual(initial.width);
	expect(await composer.boundingBox()).toEqual(initial);

	await recording.move(-24, 0);
	await expect(label).toHaveText(holdActions);
	expect(await label.evaluate((element) => new DOMMatrix(getComputedStyle(element).transform).m41)).toBeLessThan(0);
	await page.screenshot({ path: info.outputPath("mobile-voice-recording.png"), scale: "css" });
	await recording.move(0, -56);
	await expect(label).toHaveText("松手取消");
	await expect(status).toHaveAttribute("data-cancel", "true");
	await page.screenshot({ path: info.outputPath("mobile-voice-cancel.png"), scale: "css" });
	await recording.move(75, 0);
	await expect(label).toHaveText("松手编辑");
	await recording.move(0, 0);
	await expect(label).toHaveText(holdActions);
	await expect(label).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
	await recording.release("touchCancel");
	await expect(status).toHaveCount(0);
	expect(wire.uploaded.size).toBe(0);
	expect(wire.sent).toHaveLength(0);
});

test("empty mobile composer holds one line; a held recording sends one playable voice message on release", async ({
	page,
}, info) => {
	const wire = await speechWire(page);
	await page.goto("/messages/main");
	const composer = page.locator(".composer-box");
	const input = composer.getByRole("textbox");
	const mic = composer.getByRole("button", { name: "语音输入", exact: true });
	const send = composer.getByRole("button", { name: "发送", exact: true });
	await expect(input).toHaveValue("");
	await expect(input).toHaveJSProperty("placeholder", "");
	await expect(mic).toBeEnabled();
	await expect(send).toHaveCount(0);
	await expect(composer.getByRole("button")).toHaveCount(2);
	const attachment = composer.getByRole("button", { name: "添加附件", exact: true });
	const attachmentPosition = await attachment.boundingBox();
	const micPosition = await mic.boundingBox();
	const emptyHeight = (await composer.boundingBox())?.height ?? 0;
	expect(emptyHeight).toBeGreaterThan(32);
	expect(emptyHeight).toBeLessThan(58);
	await page.screenshot({ path: info.outputPath("01-text-empty.png"), scale: "css" });

	const text = "手机文字输入";
	await input.fill(text);
	await expect(send).toBeEnabled();
	// Typing reveals Send in its own slot without moving either neighboring button.
	await expect(mic).toBeVisible();
	await expect(mic).toBeEnabled();
	expect(await mic.boundingBox()).toEqual(micPosition);
	expect(await attachment.boundingBox()).toEqual(attachmentPosition);
	expect((await composer.boundingBox())?.height).toBeCloseTo(emptyHeight, 0);
	await send.tap();
	await expect.poll(() => wire.sent).toMatchObject([{ body: { body: text } }]);
	await expect(input).toHaveValue("");
	await expect(mic).toBeEnabled();

	await mic.tap();
	const hold = composer.getByRole("button", { name: "按住说话", exact: true });
	const keyboard = composer.getByRole("button", { name: "文字输入", exact: true });
	const overlay = page.locator(".composer-recording");
	const label = overlay.locator(".composer-recording-label");
	await expect(hold).toBeVisible();
	await expect(overlay).toHaveCount(0);
	await expect(keyboard).toBeVisible();
	await expect(input).not.toBeVisible();
	await expect(send).toHaveCount(0);
	expect((await composer.boundingBox())?.height).toBeCloseTo(emptyHeight, 0);
	await page.screenshot({ path: info.outputPath("05-voice-idle.png"), scale: "css" });

	const recording = await pressToTalk(page, hold);
	await expect(overlay.locator(".composer-voice-duration")).toBeVisible();
	await page.waitForTimeout(2200); // Leave time to observe play, pause and resume in the recorded fixture audio.
	expect(wire.sent).toHaveLength(1);
	expect(wire.uploaded.size).toBe(0);
	expect(wire.recognized).toHaveLength(0);
	await recording.move(0, -56);
	await expect(label).toHaveText("松手取消");
	await recording.move(0, -12);
	await expect(label).toHaveText(holdActions);
	await recording.release();
	await expect(overlay).toHaveCount(0);
	await expect
		.poll(() => wire.sent)
		.toMatchObject([
			{ body: { body: text } },
			{
				path: `/v1/conversations/${conversation.id}/messages`,
				body: {
					type: "voice",
					body: "",
					attachmentIds: ["voice-1"],
					voice: { durationMs: expect.any(Number), transcribe: true },
				},
			},
		]);
	expect(wire.recognized).toHaveLength(0);
	const audio = wire.uploaded.get("voice-1");
	if (!audio) throw new Error("No uploaded audio");
	const durationMs = wire.sent[1]?.body.voice?.durationMs;
	expect(durationMs).toBeGreaterThan(150);
	const voice = page.getByRole("button", { name: /^播放语音/ });
	await expect(voice).toBeVisible();
	await expect(voice).toHaveText(`${Math.ceil((durationMs ?? 0) / 1000)}″`);
	await expect(page.getByRole("button", { name: `打开 ${audio.attachment.name}`, exact: true })).toHaveCount(0);
	await expect(page.getByRole("log").getByText(words, { exact: true })).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("mobile-voice-sent.png"), scale: "css" });
	const pause = page.getByRole("button", { name: /^暂停语音/ });
	// The sent voice bar is re-rendered once the server confirms the message; on a slow runner the
	// first tap can land on the copy being replaced. Tap again until playback starts.
	await expect(async () => {
		if (await voice.isVisible()) await voice.tap({ timeout: 2_000 });
		await expect(pause).toHaveAttribute("data-voice-state", "playing", { timeout: 4_000 });
	}).toPass({ timeout: 20_000 });
	await pause.tap();
	await expect(voice).toHaveAttribute("data-voice-state", "paused");
	await Promise.all([expect(pause).toHaveAttribute("data-voice-state", "playing"), voice.tap()]);
	await expect(voice).toHaveAttribute("data-voice-state", "idle");
	await keyboard.tap();
	await expect(input).toHaveValue("");
	await expect(mic).toBeVisible();
	expect(wire.sent).toHaveLength(2);
});

test("cancelled or departed presses stay local; a friend gets audio without a transcription request", async ({
	page,
}, info) => {
	const wire = await speechWire(page);
	await page.goto("/messages/main");
	const mic = page.getByRole("button", { name: "语音输入", exact: true });
	const hold = page.getByRole("button", { name: "按住说话", exact: true });
	const overlay = page.locator(".composer-recording");
	await mic.tap();
	const swipe = await pressToTalk(page, hold);
	await page.waitForTimeout(700);
	await swipe.move(0, -56);
	await expect(overlay.locator(".composer-recording-label")).toHaveText("松手取消");
	await swipe.release();
	await expect(overlay).toHaveCount(0);

	const cancel = await pressToTalk(page, hold);
	await page.waitForTimeout(700);
	await cancel.release("touchCancel");
	await expect(overlay).toHaveCount(0);

	const releaseAfterNavigation = await pressToTalk(page, hold);
	await page.waitForTimeout(700);
	await page.getByRole("button", { name: "消息", exact: true }).evaluate((button: HTMLButtonElement) => button.click());
	await expect(page).toHaveURL(/\/messages$/);
	await releaseAfterNavigation.release();
	await expect(overlay).toHaveCount(0);
	expect(wire.sent).toEqual([]);
	expect(wire.uploaded.size).toBe(0);
	expect(wire.recognized).toHaveLength(0);

	await page.getByRole("button", { name: /验收好友/ }).tap();
	await expect(page).toHaveURL(/\/messages\/chat-with-friend$/);
	await mic.tap();
	const sendToFriend = await pressToTalk(page, hold);
	await page.waitForTimeout(2200);
	await sendToFriend.release();
	await expect
		.poll(() => wire.sent)
		.toMatchObject([
			{
				path: `/v1/conversations/${friend.id}/messages`,
				body: { type: "voice", body: "", attachmentIds: ["voice-1"], voice: { durationMs: expect.any(Number) } },
			},
		]);
	expect(wire.uploaded.size).toBe(1);
	expect(wire.recognized).toHaveLength(0);
	const voice = page.getByRole("button", { name: /^播放语音/ });
	await expect(voice).toBeVisible();
	await page.screenshot({ path: info.outputPath("mobile-friend-voice.png"), scale: "css" });
	await Promise.all([
		expect(page.getByRole("button", { name: /^暂停语音/ })).toBeVisible({ timeout: 15_000 }),
		voice.tap(),
	]);
});

test("reaching 60 seconds locks one recording, restores it in the same chat, and only sends on tap", async ({
	page,
}, info) => {
	await page.addInitScript(() => {
		const Worklet = AudioWorkletNode;
		window.AudioWorkletNode = class extends Worklet {
			constructor(...args: ConstructorParameters<typeof AudioWorkletNode>) {
				super(...args);
				window.addEventListener(
					"test:voice-minute",
					() => {
						const pcm = new Int16Array(1600).fill(600);
						for (let index = 0; index < 600; index++)
							this.port.onmessage?.(new MessageEvent("message", { data: pcm.buffer }));
					},
					{ once: true },
				);
			}
		};
	});
	const wire = await speechWire(page);
	await page.goto("/messages/main");
	await page.getByRole("button", { name: "语音输入", exact: true }).tap();
	const hold = page.getByRole("button", { name: "按住说话", exact: true });
	const press = await pressToTalk(page, hold);
	await page.evaluate(() => window.dispatchEvent(new Event("test:voice-minute")));
	const locked = page.getByRole("group", { name: "已锁定录音" });
	await expect(locked).toBeVisible();
	await expect(locked.getByText("1:00")).toBeVisible();
	await press.release();
	await expect(locked).toBeVisible();
	expect(wire.sent).toHaveLength(0);
	await page.screenshot({ path: info.outputPath("11-voice-locked.png"), scale: "css" });
	await page.reload();
	const recovered = page.getByRole("group", { name: "已恢复录音" });
	await expect(recovered.getByRole("button", { name: "继续录音" })).toBeVisible();
	await page.screenshot({ path: info.outputPath("12-voice-recovered.png"), scale: "css" });
	expect(wire.sent).toHaveLength(0);
	await recovered.getByRole("button", { name: "结束并发送" }).tap();
	await expect
		.poll(() => wire.sent)
		.toMatchObject([{ body: { body: "", voice: { transcribe: true, durationMs: expect.any(Number) } } }]);
	const duration = wire.sent[0]?.body.voice?.durationMs ?? 0;
	expect(duration).toBeGreaterThanOrEqual(60_000);
	const upload = wire.uploaded.values().next().value;
	expect(Math.ceil((upload?.bytes.readUInt32LE(40) ?? 0) / 32)).toBe(duration);
	expect(wire.recognized).toHaveLength(0);
	await expect(page.getByText("正在转成文字…", { exact: true })).toBeVisible();
	await page.screenshot({ path: info.outputPath("13-voice-transcribing.png"), scale: "css" });
});

test("a right swipe edits the transcript and leaves sending up to the user", async ({ page }, info) => {
	const wire = await speechWire(page);
	await mockVoicePreview(page, words, true);
	await page.goto("/messages/main");
	const composer = page.locator(".composer-box");
	await composer.getByRole("textbox").fill("原有草稿");
	await composer.getByRole("button", { name: "语音输入", exact: true }).tap();
	const press = await pressToTalk(page, composer.getByRole("button", { name: "按住说话", exact: true }));
	await page.waitForTimeout(500);
	await press.move(75, -80);
	await expect(page.locator(".composer-recording-label")).toHaveText("松手编辑");
	await expect(page.locator(".composer-recording-transcript")).toHaveText(words);
	await press.move(0, 0);
	await expect(page.locator(".composer-recording-label")).toHaveText(holdActions);
	await expect(page.locator(".composer-recording-transcript")).toHaveCount(0);
	await press.move(75, 0);
	await expect(page.locator(".composer-recording-label")).toHaveText("松手编辑");
	await page.screenshot({ path: info.outputPath("voice-to-text.png"), scale: "css" });
	await press.release();
	await expect(page.locator(".composer-recording-label")).toHaveText("正在转成文字…");
	await expect(composer.getByRole("textbox")).toHaveValue(`原有草稿\n${words}`);
	await page.screenshot({ path: info.outputPath("14-voice-edited-draft.png"), scale: "css" });
	expect(wire.recognized).toHaveLength(0);
	expect(wire.uploaded.size).toBe(0);
	expect(wire.sent).toHaveLength(0);
});

test("the text field keeps native focus and a long press never starts recording", async ({ page }, info) => {
	await page.addInitScript(() => {
		navigator.mediaDevices.getUserMedia = () => {
			document.body.dataset.unexpectedMicrophone = "true";
			return Promise.reject(new Error("Text editing must not request the microphone"));
		};
	});
	const wire = await speechWire(page);
	await page.goto("/messages/main");
	const input = page.locator(".composer-box").getByRole("textbox");
	await input.tap();
	await expect(input).toBeFocused();
	await page.screenshot({ path: info.outputPath("mobile-text-focus.png"), caret: "initial", scale: "css" });
	await input.blur();
	const press = await holdTouch(page, input);
	// The former editor recognizer started a recording after 350 ms.
	await page.waitForTimeout(500);
	await press.release();
	await expect(page.locator(".composer-recording")).toHaveCount(0);
	await expect(page.locator("body")).not.toHaveAttribute("data-unexpected-microphone");
	expect(wire.sent).toHaveLength(0);
});

test("the phone draft sits directly on the single composer card and the voice action remains a pill", async ({
	page,
}, info) => {
	await speechWire(page);
	await page.goto("/messages/main");
	const composer = page.locator(".composer-box");
	const input = composer.getByRole("textbox");
	const surface = composer.locator(".composer-input-surface");
	// One card: the draft paints nothing of its own, so the text sits inside the box's own radius
	// instead of in a second, smaller card whose corners cannot match the outer ones.
	await expect(surface).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
	await expect(surface).toHaveCSS("border-top-left-radius", "0px");
	expect(await surface.boundingBox()).toEqual(await input.boundingBox());
	// The card sits on the white dock and is the grey thing itself; nothing is inverted under it.
	await expect(composer).toHaveCSS("border-top-left-radius", "25.3px");
	await expect(composer).not.toHaveCSS("background-color", "rgb(255, 255, 255)");
	await page.screenshot({ path: info.outputPath("mobile-text-composer.png"), scale: "css" });

	await composer.getByRole("button", { name: "语音输入", exact: true }).tap();
	const hold = composer.getByRole("button", { name: "按住说话", exact: true });
	await expect(hold).toBeVisible();
	// A control on the grey card: a white pill, which is what makes it read as a button.
	await expect(hold).toHaveCSS("background-color", "rgb(255, 255, 255)");
	await expect(hold).toHaveCSS("color", "rgb(28, 31, 35)");
	await expect(hold).toHaveCSS("font-weight", "500");
	expect(
		Number.parseFloat(await hold.evaluate((element) => getComputedStyle(element).borderTopLeftRadius)),
	).toBeGreaterThan(8);
	await expect(input).toBeHidden();
	await composer.getByRole("button", { name: "文字输入", exact: true }).blur();
	await page.screenshot({ path: info.outputPath("mobile-hold-to-talk.png"), scale: "css" });

	const desktop = await page
		.context()
		.browser()
		?.newPage({
			viewport: { width: 1280, height: 800 },
			userAgent: devices["Desktop Chrome"].userAgent,
			isMobile: false,
			hasTouch: false,
		});
	if (!desktop) throw new Error("A desktop browser context is needed");
	try {
		await speechWire(desktop);
		await desktop.goto(new URL("/messages/main", page.url()).href);
		await expect(desktop.locator(".composer-box").getByRole("textbox")).toBeVisible();
		await expect(desktop.locator("[data-composer-mobile]")).toHaveCount(0);
		await expect(desktop.locator(".composer-input-surface")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
	} finally {
		await desktop.close();
	}
});
