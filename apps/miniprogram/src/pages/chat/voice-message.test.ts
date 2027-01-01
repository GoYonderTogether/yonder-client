import { voiceBubbleWidth } from "@yonder/chat-model";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { renderMessageBlock } from "./messages";

vi.mock("@tarojs/taro", () => ({ default: { getStorageSync: () => "zh-CN" } }));
vi.mock("@tarojs/components", () => ({ Button: "button", Text: "span", View: "div", Image: "img" }));
vi.mock("../../lib/runtime", () => ({ client: {} }));
vi.mock("./markdown", () => ({ MessageBody: ({ body }: { body: string }) => body }));
vi.mock("@yonder/chat-presentation", () => ({
	MessageRun: ({ children }: { children: unknown }) => children,
	MessageBubble: "div",
}));

function render(durationMs: number, transcription: "pending" | "completed" | "failed", body = "", self = true) {
	type Args = Parameters<typeof renderMessageBlock>;
	const entry = {
		id: String(durationMs),
		senderId: self ? "me" : "other",
		senderKind: "person",
		type: "text",
		body,
		voice: { durationMs, transcription },
		attachments: [{ id: "audio", kind: "audio", name: "voice.wav", mimeType: "audio/wav", size: 44 }],
	};
	return renderToStaticMarkup(
		renderMessageBlock(
			{ run: [entry] } as unknown as Args[0],
			{ memberId: "me" } as Args[1],
			{ showMessageAvatars: false, showSenderNames: false, locale: "zh-CN", contacts: [] },
			vi.fn(),
			{ replies: new Map() } as Args[4],
		),
	);
}

test("a completed voice shows only its transcript while an empty result retains playback", () => {
	const text = render(44000, "completed", "今天先梳理一下会议记录。");
	expect(text).toContain("今天先梳理一下会议记录。");
	expect(text).not.toContain("message-voice-button");
	expect(render(44000, "completed", " ")).toContain("message-voice-button");
});

test("a voice clip uses one icon and the same length and width as web", () => {
	for (const [ms, label, self] of [
		[1600, "1″", false],
		[255254, "4:15", true],
	] as const) {
		const clip = render(ms, "pending", "", self);
		expect(clip).toContain("mini-voice-icon");
		expect(clip).toContain(`width:${voiceBubbleWidth(ms)}`);
		expect(clip).toContain(`播放语音 · ${label}`);
		expect(clip).not.toMatch(/正在转录|message-voice-wave|▶/);
	}
});
