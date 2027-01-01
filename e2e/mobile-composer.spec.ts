import { resolve } from "node:path";
import { devices, expect, type Locator, type Page, test } from "@playwright/test";
import type { Message, SendMessageRequest } from "@yonder/protocol";
import { conversation, isolateChat, message } from "./chat-fixture.ts";
import { expectSolidSurface } from "./fixtures/surface.ts";
import { dragExcerptHandle, selectMessageText } from "./fixtures/touch-excerpt.ts";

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

async function speechWire(page: Page, items: Message[] = []) {
	await isolateChat(page, { items });
	const uploaded: string[] = [];
	const sent: { path: string; body: SendMessageRequest }[] = [];
	page.on("request", (request) => {
		if (request.method() !== "POST") return;
		const path = new URL(request.url()).pathname;
		if (path === "/v1/attachments" || path === "/v1/audio/transcriptions") uploaded.push(path);
		if (path.endsWith("/messages")) sent.push({ path, body: request.postDataJSON() });
	});
	return { sent, uploaded };
}

async function mockRecognition(
	page: Page,
	finalText?: string,
	disconnectAttempts = 0,
	firstFrame?: (pcm: Buffer) => void,
) {
	let pcmBytes = 0;
	let sessions = 0;
	await page.routeWebSocket(
		(url) => url.pathname === "/v1/audio/transcriptions/realtime",
		(socket) => {
			const attempt = ++sessions;
			let sessionId: string;
			socket.onMessage((message) => {
				if (typeof message !== "string") {
					if (pcmBytes === 0) firstFrame?.(message);
					pcmBytes += message.length;
					return;
				}
				const event = JSON.parse(message);
				if (event.type === "finish" && finalText) {
					if (attempt <= disconnectAttempts) {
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

async function pressToTalk(page: Page, button: Locator, hint = "松手发送，上移取消") {
	await expect(button).toBeEnabled();
	const box = await button.boundingBox();
	if (!box) throw new Error("Press-to-talk button is outside the screen");
	const session = await page.context().newCDPSession(page);
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2;
	await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
	await expect(page.locator(".composer-recording-label").first()).toHaveText(hint, { timeout: 15_000 });
	return {
		move: (dx: number, dy: number) =>
			session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx, y: y + dy }] }),
		release: async (type: "touchEnd" | "touchCancel" = "touchEnd") => {
			await session.send("Input.dispatchTouchEvent", { type, touchPoints: [] });
			await session.detach();
		},
	};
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
	let firstPcm: Buffer | undefined;
	const capturedBytes = await mockRecognition(page, words, 0, (frame) => {
		firstPcm = frame;
	});
	await page.goto("/messages/main");
	await page.getByRole("button", { name: "语音输入", exact: true }).tap();
	const hold = page.getByRole("button", { name: "按住说话", exact: true });
	const overlay = page.locator(".composer-recording");
	const body = page.locator("body");
	for (const attempt of ["1", "2"]) {
		const press = await pressToTalk(page, hold, "麦克风准备中…");
		await expect(hold).toHaveText("按住说话");
		await expect(body).toHaveAttribute("data-pending-microphone", attempt);
		await expect(overlay).not.toHaveAttribute("data-ready", "true");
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
	expect(wire.uploaded).toHaveLength(0);
	expect(capturedBytes()).toBe(0);
	const press = await pressToTalk(page, hold, "麦克风准备中…");
	await expect(body).toHaveAttribute("data-pending-microphone", "3");
	await page.evaluate(() => window.dispatchEvent(new Event("test:microphone-ready")));
	await expect(overlay).toHaveAttribute("data-ready", "true");
	await expect(overlay.locator(".composer-recording-label")).toHaveText("松手发送，上移取消");
	// Wait for the 200 ms minimum before releasing.
	await expect.poll(capturedBytes).toBeGreaterThan(16_000 * 2 * 0.2);
	expect(wire.sent).toEqual([]);
	await press.release();
	await expect
		.poll(() => wire.sent)
		.toMatchObject([{ path: `/v1/conversations/${conversation.id}/messages`, body: { type: "text", body: words } }]);
	expect(firstPcm?.length).toBe(640);
	expect(wire.sent[0]?.body.clientNonce).toMatch(/^hold:/);
	expect(wire.uploaded).toHaveLength(0);
	await expect(page.getByRole("button", { name: /^播放语音/ })).toHaveCount(0);
});

test("empty mobile composer holds one line; a held recording sends only final text on release", async ({
	page,
}, info) => {
	const wire = await speechWire(page);
	const finalText = `${words}，追加尾句。`;
	const bytes = await mockRecognition(page, finalText);
	await page.goto("/messages/main");
	const composer = page.locator(".composer-box");
	const input = composer.getByRole("textbox");
	const mic = composer.getByRole("button", { name: "语音输入", exact: true });
	const send = composer.getByRole("button", { name: "发送", exact: true });
	await expect(input).toHaveValue("");
	await expect(input).toHaveJSProperty("placeholder", "发消息或按住说话…");
	await expect(mic).toBeEnabled();
	await expect(send).toHaveCount(0);
	await expect(composer.getByRole("button")).toHaveCount(2);
	const emptyHeight = (await composer.boundingBox())?.height ?? 0;
	expect(emptyHeight).toBeGreaterThan(32);
	expect(emptyHeight).toBeLessThan(58);
	await page.screenshot({ path: info.outputPath("01-text-empty.png"), scale: "css" });

	const text = "手机文字输入";
	await input.fill(text);
	await expect(send).toBeEnabled();
	await expect(input).toHaveAttribute("enterkeyhint", "send");
	await expect(mic).toBeVisible();
	await expect(mic).toBeEnabled();
	expect((await composer.boundingBox())?.height).toBeCloseTo(emptyHeight, 0);
	await send.tap();
	await expect.poll(() => wire.sent).toMatchObject([{ body: { body: text } }]);
	await expect(input).toHaveValue("");
	await expect(send).toHaveCount(0);
	await expect(composer.getByRole("button", { name: "添加附件", exact: true })).toBeEnabled();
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
	await expect(overlay.locator(".composer-recording-wave")).toBeVisible();
	await page.screenshot({ path: info.outputPath("07-voice-waveform.png"), scale: "css" });
	await expect.poll(bytes).toBeGreaterThan(8000);
	await expect(overlay.getByText(words)).toHaveCount(0);
	await expect(overlay.locator(".composer-recording-wave i")).toHaveCount(55);
	await expect(overlay.locator("button")).toHaveCount(0);
	const box = await label.boundingBox();
	expect(box?.y).toBeGreaterThan((page.viewportSize()?.height ?? 664) * 0.5);
	await recording.move(80, 0);
	await expect(label).toHaveText("松手发送，上移取消");
	await recording.move(0, -58);
	await expect(label).toHaveText("松手取消");
	await recording.move(0, -46);
	await expect(label).toHaveText("松手取消");
	await recording.move(0, -12);
	await expect(label).toHaveText("松手发送，上移取消");
	expect(wire.sent).toHaveLength(1);
	await recording.release();
	await expect
		.poll(() => wire.sent)
		.toMatchObject([{ body: { body: text } }, { body: { type: "text", body: finalText } }]);
	await expect(page.getByRole("log").getByText(finalText, { exact: true })).toBeVisible();
	expect(wire.uploaded).toHaveLength(0);
	expect(wire.sent[1]?.body.voice).toBeUndefined();
	await expect(input).toHaveValue("");
	await page.screenshot({ path: info.outputPath("mobile-voice-sent.png"), scale: "css" });
});

test("sliding up, cancelling a touch or changing tabs cannot send", async ({ page }) => {
	const wire = await speechWire(page);
	await mockRecognition(page, words);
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

	const retry = page.getByRole("log").getByRole("button", { name: "语音未发送，点击重试" });
	await expect(retry).toHaveCount(1);
	if (!(await hold.isVisible())) await mic.tap();
	const releaseAfterNavigation = await pressToTalk(page, hold);
	await page.waitForTimeout(700);
	// The phone's dock is 聊天 / 记录 / 持续关注 now (the Messages tab retired with a91a09a5c): leaving the
	// chat for a tab root must still cancel the press without sending.
	await page
		.locator("[data-liquid-lens-bar]")
		.getByRole("button", { name: "记录", exact: true })
		.evaluate((button: HTMLButtonElement) => button.click());
	await expect(page).toHaveURL(/\/memory$/);
	await releaseAfterNavigation.release();
	await expect(overlay).toHaveCount(0);
	expect(wire.sent).toEqual([]);
	expect(wire.uploaded).toHaveLength(0);

	await page.locator("[data-liquid-lens-bar]").getByRole("button", { name: "聊天", exact: true }).tap();
	await expect(page).toHaveURL(/\/ai$/);
	await expect(retry).toHaveCount(2);

	if (!(await hold.isVisible())) await mic.tap();
	await expect(hold).toBeVisible();
	const fresh = await pressToTalk(page, hold);
	await page.waitForTimeout(650);
	await fresh.release();
	await expect.poll(() => wire.sent).toMatchObject([{ body: { type: "text", body: words } }]);
	expect(wire.uploaded).toHaveLength(0);
});

test("holding for a minute keeps listening and never auto-sends", async ({ page }) => {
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
	await mockRecognition(page, words);
	await page.goto("/messages/main");
	await page.getByRole("button", { name: "语音输入", exact: true }).tap();
	const hold = page.getByRole("button", { name: "按住说话", exact: true });
	const press = await pressToTalk(page, hold);
	await page.evaluate(() => window.dispatchEvent(new Event("test:voice-minute")));

	await expect(page.locator(".composer-recording-label")).toHaveText("松手发送，上移取消");
	expect(wire.sent).toHaveLength(0);
	await press.move(0, -92);
	await press.release();
	await expect(page.locator(".composer-recording")).toHaveCount(0);
	expect(wire.sent).toHaveLength(0);
	expect(wire.uploaded).toHaveLength(0);
});

const fallbackAudio = { id: "audio-01", kind: "audio" as const, name: "voice.wav", mimeType: "audio/wav", size: 12000 };

test("an interrupted recording survives reload as a playable failed bubble and sends only on retry", async ({
	page,
}) => {
	const wire = await speechWire(page);
	const bytes = await mockRecognition(page, words);
	await page.route("**/v1/attachments", (route) => route.fulfill({ json: fallbackAudio }));
	await page.goto("/messages/main");
	const input = page.locator(".composer-box textarea");
	await input.fill("原有草稿");
	await page.getByRole("button", { name: "语音输入", exact: true }).tap();
	const press = await pressToTalk(page, page.getByRole("button", { name: "按住说话", exact: true }));
	await expect.poll(bytes).toBeGreaterThan(27000);
	await press.release("touchCancel");
	const log = page.getByRole("log");
	const retry = log.getByRole("button", { name: "语音未发送，点击重试" });
	await expect(retry).toBeVisible();
	await page.reload();
	await expect(retry).toBeVisible();
	await log.getByRole("button", { name: /^播放语音/ }).tap();
	await log.getByRole("button", { name: /^暂停语音/ }).tap();
	await expect(input).toHaveValue("原有草稿");
	await expect(page.getByText(/录音中断|原音已保留|正在转写|发送并转写|转文字编辑/)).toHaveCount(0);
	expect(wire.sent).toEqual([]);
	expect(wire.uploaded).toEqual([]);
	await retry.tap();
	await expect
		.poll(() => wire.sent)
		.toMatchObject([{ body: { type: "voice", voice: { transcribe: true }, attachmentIds: [fallbackAudio.id] } }]);
	await expect(retry).toHaveCount(0);
	expect(wire.uploaded).toEqual(["/v1/attachments"]);
	expect(wire.sent).toHaveLength(1);
});

test("a disconnect at 5.9s sends all 255s in order for one private Bot transcription", async ({ page }) => {
	// Keep the real worklet's startup and flush, but control PCM time independently of browser scheduling.
	await page.addInitScript(() => {
		const Worklet = AudioWorkletNode;
		window.AudioWorkletNode = class extends Worklet {
			constructor(...args: ConstructorParameters<typeof AudioWorkletNode>) {
				super(...args);
				let frame = 0;
				const emitUntil = (end: number) => {
					while (frame < end) {
						const pcm = new Int16Array(1600).fill(++frame);
						this.port.onmessage?.(new MessageEvent("message", { data: pcm.buffer }));
					}
				};
				this.port.addEventListener("message", (event) => {
					if (event.data === "flushed") return;
					event.stopImmediatePropagation();
					emitUntil(1);
				});
				window.addEventListener("test:disconnect", () => emitUntil(59), { once: true });
				window.addEventListener("test:remaining", () => emitUntil(2550), { once: true });
			}
		};
	});
	const wire = await speechWire(page);
	let forwarded = 0;
	await page.routeWebSocket("**/v1/audio/transcriptions/realtime*", (socket) => {
		socket.onMessage((data) => {
			if (typeof data === "string") {
				const event = JSON.parse(data);
				if (event.type === "start") socket.send(JSON.stringify({ type: "ready", sessionId: event.sessionId }));
			} else {
				forwarded += data.length;
				if (forwarded === 5900 * 32) socket.close({ code: 1011 });
			}
		});
	});
	const uploads: number[] = [];
	const starts: number[] = [];
	await page.route("**/v1/attachments/direct/start", (route) => {
		starts.push(route.request().postDataJSON().size);
		return route.fulfill({ json: { kind: "relay" } });
	});
	await page.route("**/v1/attachments", async (route) => {
		const request = route.request();
		const form = await new Request(request.url(), {
			method: "POST",
			headers: { "content-type": request.headers()["content-type"] ?? "" },
			body: new Uint8Array(request.postDataBuffer() ?? []),
		}).formData();
		const file = form.get("file");
		if (!(file instanceof File)) throw new Error("Missing voice upload");
		const wav = Buffer.from(await file.arrayBuffer());
		expect(file.type).toBe("audio/wav");
		expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
		expect(wav.readUInt32LE(40)).toBe(file.size - 44);
		const offset = uploads.length === 0 ? 0 : 2400;
		// Trace one assertion per upload while checking every 100 ms frame in order.
		const frames: number[] = [];
		for (let pos = 44; pos < file.size; pos += 3200) frames.push(wav.readInt16LE(pos));
		expect(frames).toEqual(Array.from({ length: offset === 0 ? 2400 : 150 }, (_, index) => offset + index + 1));
		uploads.push(file.size);
		return route.fulfill({ json: { ...fallbackAudio, id: `audio-${uploads.length}`, size: file.size } });
	});
	await page.goto("/messages/main");
	const input = page.locator(".composer-box textarea");
	await input.fill("原有草稿");
	await page.getByRole("button", { name: "语音输入", exact: true }).tap();
	const press = await pressToTalk(page, page.getByRole("button", { name: "按住说话", exact: true }));
	await expect.poll(() => forwarded).toBe(3200);
	await page.evaluate(() => window.dispatchEvent(new Event("test:disconnect")));
	await expect.poll(() => forwarded).toBe(5900 * 32);
	await page.evaluate(() => window.dispatchEvent(new Event("test:remaining")));
	await expect(page.locator(".composer-recording")).toHaveText("松手发送，上移取消");
	await expect(page.locator(".composer-recording-time")).toHaveCount(0);
	expect(wire.sent).toEqual([]);
	await press.release();
	await expect
		.poll(() => wire.sent)
		.toMatchObject([
			{
				body: {
					type: "voice",
					body: "",
					voice: { durationMs: 255000, transcribe: true },
					attachmentIds: ["audio-1", "audio-2"],
				},
			},
		]);
	expect(starts).toEqual([7680044]);
	expect(uploads).toEqual([7680044, 480044]);
	await expect(input).toHaveValue("原有草稿");
	expect(wire.uploaded).toEqual(["/v1/attachments", "/v1/attachments"]);
});

test("a failed fallback send can play and retry the same clip with transcription", async ({ page }) => {
	const items: Message[] = [];
	const wire = await speechWire(page, items);
	const bytes = await mockRecognition(page, "   ");
	await page.route("**/v1/attachments", (route) => route.fulfill({ json: fallbackAudio }));
	await page.route("**/v1/conversations/*/messages", (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		if (wire.sent.length === 1)
			return route.fulfill({ status: 503, json: { error: { code: "upstream_unavailable" } } });
		const body = route.request().postDataJSON();
		const sent = {
			...message("sent-01", "", true),
			clientNonce: body.clientNonce,
			voice: { durationMs: body.voice.durationMs },
			attachments: [fallbackAudio],
		};
		items.push(sent);
		return route.fulfill({ json: { message: sent, clientNonce: body.clientNonce } });
	});
	await page.goto("/ai");
	const press = await pressToTalk(page, page.locator(".composer-text:visible").first());
	await expect.poll(bytes).toBeGreaterThan(18000);
	await press.release();
	const retry = page.getByRole("button", { name: "语音未发送，点击重试" });
	await expect(retry).toBeVisible();
	expect(wire.sent).toHaveLength(1);
	expect(wire.sent[0]?.body.voice?.transcribe).toBe(true);
	await page.reload();
	await expect(retry).toBeVisible();
	const play = page.locator("[data-voice-state]");
	await play.tap();
	await expect(play).toHaveAttribute("data-voice-state", "playing");
	await retry.tap();
	await expect.poll(() => wire.sent.length).toBe(2);
	await expect(retry).toHaveCount(0);
	await expect(play).toHaveCount(1);
	expect(wire.sent[1]).toEqual(wire.sent[0]);
	expect(wire.uploaded).toEqual(["/v1/attachments"]);
});

test("a timed out recognizer preserves an uncreated task through reload for user retry", async ({ page }) => {
	const wire = await speechWire(page);
	const bytes = await mockRecognition(page);
	const nonces: string[] = [];
	await page.route("**/v1/attachments", (route) => {
		nonces.push(route.request().headers()["idempotency-key"] ?? "");
		return route.fulfill({ status: 503, json: { error: { code: "upstream_unavailable" } } });
	});
	await page.goto("/tasks/new");
	const press = await pressToTalk(page, page.locator(".composer-text:visible").first());
	await expect.poll(bytes).toBeGreaterThan(8000);
	await press.release();
	const sendAudio = page.getByRole("button", { name: "语音未发送，点击重试" });
	await expect(sendAudio).toBeVisible({ timeout: 15000 });
	await page.reload();
	await expect(sendAudio).toBeVisible();
	expect(wire.uploaded).toEqual(["/v1/attachments"]);
	expect(wire.sent).toEqual([]);
	expect(nonces).toHaveLength(1);
	await sendAudio.tap();
	await expect.poll(() => nonces.length).toBe(2);
	expect(nonces[0]).toBeTruthy();
	expect(nonces[1]).toEqual(nonces[0]);
	await expect(sendAudio).toBeVisible();
	await page.getByRole("button", { name: "取消", exact: true }).tap();
	await expect(sendAudio).toHaveCount(0);
	await expect(page.getByRole("button", { name: "语音输入", exact: true })).toBeEnabled();
	expect(wire.sent).toHaveLength(0);
});

test("a spoken follow-up references the selected message and clears the quote after sending", async ({ page }) => {
	const source = message("source-01", "下次什么时候再见？");
	const wire = await speechWire(page, [source]);
	const bytes = await mockRecognition(page, words);
	await page.goto("/ai");
	const body = page.locator("[data-message-id=source-01] .message-content");
	await selectMessageText(page, body);
	await dragExcerptHandle(page, body, "end", 2);
	const quote = page.locator("[data-message-quote-draft]");
	await expect(quote).toContainText("下次");
	await expect(quote).not.toContainText("什么时候");
	await page.locator("[data-excerpt-menu]").getByRole("button", { name: "追问", exact: true }).tap();
	await page.getByRole("button", { name: "语音输入", exact: true }).tap();
	const card = page.locator(".composer-box:visible").first();
	const rect = await card.boundingBox();
	const press = await pressToTalk(page, page.getByRole("button", { name: "按住说话", exact: true }));
	await expect(card).toHaveCSS("opacity", "0");
	expect(await card.boundingBox()).toEqual(rect);
	await expect.poll(bytes).toBeGreaterThan(7500);
	await press.release();
	await expect(card).toHaveCSS("opacity", "1");
	await expect
		.poll(() => wire.sent)
		.toMatchObject([{ body: { type: "text", body: `> 「下次」\n\n${words}`, replyToId: source.id } }]);
	await expect(quote).toHaveCount(0);
	expect(wire.uploaded).toHaveLength(0);
});

test("a tap still focuses the empty editor, while a hold sends only recognized text", async ({ page }, info) => {
	await page.addInitScript(() => {
		const microphone = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
		navigator.mediaDevices.getUserMedia = (options) => {
			document.body.dataset.requestedAudio = "yes";
			return microphone(options);
		};
	});
	const wire = await speechWire(page);
	const finalText = `${words}，不要遗漏尾句。`;
	await mockRecognition(page, finalText);
	await page.goto("/messages/main");
	const composer = page.locator(".composer-box");
	const input = composer.getByRole("textbox");
	await expect(composer.getByText(/可按住\s*转文字/)).toHaveCount(0);
	await expect(input).toHaveAccessibleDescription("松手发送，上移取消");
	const hitsEditor = () =>
		input.evaluate((editor) => {
			const { x, y, width, height } = editor.getBoundingClientRect();
			return document.elementFromPoint(x + width / 2, y + height / 2) === editor;
		});
	// A direct hit on the editable element lets touch hosts start focus/magnifier before the hold.
	expect(await hitsEditor()).toBe(false);
	await composer.locator(".composer-input-surface").evaluate((surface) => {
		const record = (event: Event) => {
			(window as unknown as Record<string, boolean>)[`__${event.type}Prevented`] = event.defaultPrevented;
		};
		surface.addEventListener("pointerdown", record, { once: true });
		surface.addEventListener("touchstart", record, { once: true });
	});
	await composer.locator(".composer-input-surface").tap();
	expect(
		await page.evaluate(() => ({
			pointerdown: (window as unknown as Record<string, boolean>).__pointerdownPrevented,
			touchstart: (window as unknown as Record<string, boolean>).__touchstartPrevented,
		})),
	).toEqual({ pointerdown: false, touchstart: false });
	await expect(input).toBeFocused();
	expect(await hitsEditor()).toBe(true);
	await expect(page.locator("body")).not.toHaveAttribute("data-requested-audio");
	await page.screenshot({ path: info.outputPath("02-text-focus.png"), caret: "initial", scale: "css" });
	await input.fill("草稿");
	await input.blur();
	expect(await hitsEditor()).toBe(true);
	await input.fill("");
	await input.blur();
	expect(await hitsEditor()).toBe(false);
	const held = await pressToTalk(page, input);
	await page.waitForTimeout(500);

	await held.move(-65, -72);
	await expect(page.locator(".composer-recording-label")).toHaveText("松手取消");
	await page.screenshot({ path: info.outputPath("03a-text-cancel.png"), scale: "css" });
	await held.move(0, 0);
	await expect(page.locator(".composer-recording-label")).toHaveText("松手发送，上移取消");
	await expect(page.getByText(words, { exact: true })).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("03-text-recording.png"), scale: "css" });
	await held.release();
	await expect.poll(() => wire.sent).toMatchObject([{ body: { type: "text", body: finalText } }]);
	await expect(input).toHaveValue("");
	await expect(input).not.toBeFocused();
	expect(wire.uploaded).toHaveLength(0);

	const androidContext = await page
		.context()
		.browser()
		?.newContext({
			...devices["Pixel 7"],
			reducedMotion: "reduce",
		});
	if (!androidContext) throw new Error("An Android browser context is needed");
	try {
		const androidPage = await androidContext.newPage();
		await speechWire(androidPage);
		await androidPage.goto(new URL("/messages/main", page.url()).href);
		const androidComposer = androidPage.locator(".composer-box");
		const androidInput = androidComposer.getByRole("textbox");
		const androidHitsEditor = () =>
			androidInput.evaluate((editor) => {
				const { x, y, width, height } = editor.getBoundingClientRect();
				return document.elementFromPoint(x + width / 2, y + height / 2) === editor;
			});
		expect(await androidHitsEditor()).toBe(false);
		await androidComposer.locator(".composer-input-surface").evaluate((surface) => {
			const record = (event: Event) => {
				(window as unknown as Record<string, boolean>)[`__${event.type}Prevented`] = event.defaultPrevented;
			};
			surface.addEventListener("pointerdown", record, { once: true });
			surface.addEventListener("touchstart", record, { once: true });
		});
		await androidComposer.locator(".composer-input-surface").tap();
		expect(
			await androidPage.evaluate(() => ({
				pointerdown: (window as unknown as Record<string, boolean>).__pointerdownPrevented,
				touchstart: (window as unknown as Record<string, boolean>).__touchstartPrevented,
			})),
		).toEqual({ pointerdown: false, touchstart: false });
		await expect(androidInput).toBeFocused();
		expect(await androidHitsEditor()).toBe(true);
	} finally {
		await androidContext.close();
	}
});

test("the phone draft sits directly on the single composer card and the voice action remains a pill", async ({
	page,
}, info) => {
	await speechWire(page);
	await page.goto("/messages/main");
	const composer = page.locator(".composer-box");
	const input = composer.getByRole("textbox");
	const surface = composer.locator(".composer-input-surface");
	const hint = composer.getByText(/可按住\s*转文字/);
	await expect(hint).toHaveCount(0);
	await expect(input).toHaveAttribute("data-text-hold", "true");
	await expect(input).toHaveAccessibleDescription("松手发送，上移取消");
	// One card: the draft paints nothing of its own, so the text sits inside the box's own radius
	// instead of in a second, smaller card whose corners cannot match the outer ones.
	await expect(surface).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
	await expect(surface).toHaveCSS("border-top-left-radius", "0px");
	expect(await surface.boundingBox()).toEqual(await input.boundingBox());
	await expectSolidSurface(composer);
	await expect(composer).toHaveCSS("border-top-left-radius", "25.3px");
	await expect(composer).toHaveCSS("background-color", "rgb(255, 255, 255)");
	await page.screenshot({ path: info.outputPath("mobile-text-composer.png"), scale: "css" });

	await composer.getByRole("button", { name: "语音输入", exact: true }).tap();
	const hold = composer.getByRole("button", { name: "按住说话", exact: true });
	await expect(hold).toBeVisible();
	await expectSolidSurface(hold);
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
		await expectSolidSurface(desktop.locator(".composer-box"));
		await expect(desktop.locator(".composer-input-surface")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
		await expect(desktop.locator(".composer-text-hold-hint")).toHaveCount(0);
	} finally {
		await desktop.close();
	}
});
