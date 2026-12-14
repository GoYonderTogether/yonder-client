// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import type { Conversation, Member } from "@yonder/protocol";
import { expect, test, vi } from "vitest";
import { recordingBot, useRecordingBot } from "./recording-bot.ts";
import type { MeetingRecording } from "./types.ts";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../lib/meeting-recorder.ts", () => ({ invokeMeetingRecorder: invoke }));
vi.mock("../../lib/keychain.ts", () => ({ isTauri: () => true }));
vi.mock("../../lib/platform.ts", () => ({ currentPlatform: () => "ios" }));

const record: MeetingRecording = {
	id: "meeting",
	ownerId: "me",
	conversationId: "source",
	state: "recording",
	title: "",
	startedAt: 1,
	endedAt: null,
	durationMs: 0,
	savedDurationMs: 0,
	sampleRate: 16000,
	channels: 1,
	segments: [],
	error: null,
};
const portrait = "https://cdn.yonder.zethai.cn/files/avatars/account/0123456789abcdef.png?v=0123456789ab";
const bot: Member = {
	id: "other-bot",
	ownerId: "me",
	kind: "bot",
	displayName: "Kit",
	handle: "kit",
	avatarUrl: portrait,
	bio: null,
	createdAt: "",
	version: 1,
	isDefault: false,
};
const ctx = { personId: "me", bot: { ...bot, id: "main", isDefault: true, avatarUrl: null }, contacts: [bot] };
const me = { memberId: "me", kind: "person" as const, displayName: "Me", handle: "me", avatarUrl: null };
const peer = {
	memberId: bot.id,
	kind: bot.kind,
	displayName: bot.displayName,
	handle: bot.handle,
	avatarUrl: portrait,
};
const source: Conversation = {
	id: "source",
	kind: "direct",
	members: [me, peer],
	title: null,
	lastMessageAt: null,
	unreadCount: 0,
	pinned: false,
	version: 1,
};

test("only the recording's own direct Bot can supply a portrait, including a non-default Bot", () => {
	const open = { ...source, id: "other", members: [me, { ...peer, memberId: "main", avatarUrl: null }] };
	expect(recordingBot(record, [open, source], ctx)).toMatchObject({ name: bot.displayName, portrait });
	expect(recordingBot(record, [open], ctx)).toBeUndefined();
	expect(recordingBot(record, [source], { ...ctx, personId: "someone_else" })).toBeUndefined();
	expect(recordingBot(record, [source], { ...ctx, contacts: [{ ...bot, ownerId: "other" }] })).toBeUndefined();
	expect(recordingBot(record, [{ ...source, kind: "group" }], ctx)).toBeUndefined();
	expect(
		recordingBot(
			record,
			[{ ...source, visit: { id: "guest", role: "host", state: "open", trialLimit: 0, trialSent: 0, botId: bot.id } }],
			ctx,
		),
	).toBeUndefined();
	expect(
		recordingBot(
			{ ...record, backup: { meetingId: "foreign", sourceId: "x", clockOffsetMs: 0, firstSegmentIndex: 0 } },
			[source],
			ctx,
		),
	).toBeUndefined();
});

test("only vetted file origins and shapes are used, and explicit classic art overrides an old tint", () => {
	const look = (avatarUrl: string | null) =>
		recordingBot(record, [{ ...source, members: [me, { ...peer, avatarUrl, avatarColor: "2" }] }], ctx);
	for (const url of [
		portrait.replace("cdn.yonder.zethai.cn", "third-party.example"),
		portrait.replace("https://", "https://user@"),
		portrait.replace("avatars", "documents"),
		portrait.replace(".png", ".svg"),
		portrait + "&extra=1",
	])
		expect(look(url)?.portrait).toBeUndefined();
	expect(look(null)?.color).toBe("2");
	expect(look(portrait.replace("0123456789abcdef", "9cc9461519bfa928"))?.color).toBeUndefined();
	for (const ext of ["jpg", "png", "webp"]) {
		const url = portrait.replace(".png", `.${ext}`);
		expect(look(url)?.portrait).toBe(url);
	}
});

test.each(["switch accounts", "stop"])("discard late image reads on %s", async (mode) => {
	let release!: (value: number[]) => void;
	invoke.mockReset().mockReturnValue(
		new Promise<number[]>((resolve) => {
			release = resolve;
		}),
	);
	const { rerender, unmount } = renderHook(
		(active: boolean) =>
			useRecordingBot(!active && mode === "stop" ? undefined : record, [source], {
				...ctx,
				personId: active || mode === "stop" ? "me" : "different",
			}),
		{ initialProps: true },
	);
	expect(invoke).toHaveBeenCalledWith("read_avatar", {
		ownerId: "me",
		recordingId: "meeting",
		conversationId: "source",
		avatarPath: new URL(portrait).pathname,
	});
	rerender(false);
	await act(async () => release([1, 2]));
	unmount();
	expect(invoke).toHaveBeenCalledTimes(1);
});
