// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ConversationGroupContext } from "@yonder/chat-model";
import type { Conversation, ItemDetail, MeetingLiveCurrent, Message } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { useState } from "react";
import { I18nextProvider } from "react-i18next";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Spoken } from "../lib/chat-voice.ts";
import type { ItemFocus } from "../pages/item-focus.ts";
import type { ComposerProps } from "./composer-props.ts";
import type { DraftQuote, ReadingQuote } from "./composer-quote.tsx";
import { FrameComposer } from "./frame-composer.tsx";
import { useFrameChat } from "./use-frame-chat.ts";
import type { useFrameMeeting } from "./use-frame-meeting.ts";

type UnsentVoice = { spoken: Spoken; quote: DraftQuote | undefined; recordingId: string | null };
type DraftEntry = {
	readingQuote?: ReadingQuote | undefined;
	text: string;
	quote: DraftQuote | undefined;
	unsentVoice: UnsentVoice | undefined;
};

const mocks = vi.hoisted(() => ({
	enqueue: vi.fn<(input: Record<string, unknown>, onDelivered?: () => void) => Promise<void>>(),
	interrupted: vi.fn<(conversation: string, input: Record<string, unknown>) => Promise<void>>(),
	replay: vi.fn(),
	liveScene: null as MeetingLiveCurrent | null,
	local: false,
	startLocal: vi.fn(() => "local-1"),
	drafts: new Map<string, DraftEntry>(),
	setQuoteSpy: vi.fn(),
	setTextSpy: vi.fn(),
	setUnsentVoiceSpy: vi.fn(),
	captured: {
		onVoiceActivityChange: undefined as ((active: boolean) => void) | undefined,
		onSendVoice: undefined as ComposerProps["onSendVoice"] | undefined,
		retry: undefined as (() => void) | undefined,
		activityHistory: [] as Array<((active: boolean) => void) | undefined>,
	},
	listeners: new Set<() => void>(),
}));

function notifyDrafts() {
	for (const listener of mocks.listeners) listener();
}

function getDraft(scope: string): DraftEntry {
	const existing = mocks.drafts.get(scope);
	if (existing) return existing;
	const created: DraftEntry = { text: "", quote: undefined, unsentVoice: undefined };
	mocks.drafts.set(scope, created);
	return created;
}

vi.mock("@yonder/ui-data", () => ({
	keys: { meetings: { liveScene: () => ["meetings", "live-scene"] } },
	useData: () => ({ api: {} }),
	useApi: () => ({}),
	useSkills: () => ({ data: { items: [] } }),
	useTaskSessionModelSaving: () => false,
	useCompactConversation: () => ({
		isPending: false,
		isError: false,
		data: undefined,
		error: null,
		run: vi.fn(),
		reset: vi.fn(),
	}),
	useConnectors: () => ({ data: { items: [] }, isError: false, isLoading: false }),
	useExternalApprovals: () => ({ query: { data: { items: [] }, refetch: vi.fn() }, decide: vi.fn() }),
	useCreateItem: () => ({ isPending: false, mutateAsync: vi.fn() }),
	useDataQueryClient: () => ({ getQueryData: () => mocks.liveScene }),
	useItemSession: () => ({ data: undefined }),
	useMessages: () => ({ data: { pages: [] } }),
	useSendMessage: (conversation: string) => ({
		enqueue: mocks.enqueue,
		enqueueInterrupted: (input: Record<string, unknown>) => mocks.interrupted(conversation, input),
	}),
}));

vi.mock("../preview/use-attachment-blob.ts", () => ({ useAttachmentBlob: () => ({}) }));
vi.mock("../lib/replay-voice.ts", () => ({ replayVoice: mocks.replay }));

vi.mock("../lib/local-files.ts", () => ({
	localFilesSupported: () => false,
	invokeLocalFiles: vi.fn(),
}));

vi.mock("../lib/platform.ts", () => ({
	isDesktopExperience: () => false,
}));

vi.mock("../lib/notification-permission.ts", () => ({
	notificationSendCallback: () => undefined,
}));

vi.mock("./use-new-task-model.ts", () => ({
	useNewTaskModel: () => ({
		picker: null,
		local: mocks.local,
		params: {},
		accepts: () => true,
		startLocal: mocks.startLocal,
	}),
}));

vi.mock("./use-direct-attachment-send.ts", () => ({
	useDirectAttachmentSend: () => ({ enabled: false, error: "" }),
}));

vi.mock("./visit-relay.tsx", () => ({
	useVisitRelay: () => ({ action: undefined, status: null }),
}));

vi.mock("./reading-source.tsx", () => ({
	ReadingSourceChip: () => null,
}));

vi.mock("./voice-retry.tsx", () => ({
	VoiceRetry: ({ retry, disabled }: { retry: () => void; disabled: boolean }) => {
		mocks.captured.retry = retry;
		return (
			<button type="button" disabled={disabled} onClick={retry}>
				retry-voice
			</button>
		);
	},
}));

vi.mock("./composer.tsx", () => ({
	Composer: ({ onVoiceActivityChange, onSendVoice, readOnly, draft }: ComposerProps) => {
		mocks.captured.onVoiceActivityChange = onVoiceActivityChange;
		mocks.captured.onSendVoice = onSendVoice;
		mocks.captured.activityHistory.push(onVoiceActivityChange);
		return <textarea readOnly={readOnly} value={draft} onChange={() => {}} />;
	},
}));

vi.mock("./use-chat-draft.ts", () => ({
	useChatDraft: (owner: string | undefined, conversation: string | undefined) => {
		const [, setVersion] = useState(0);
		const scope = owner && conversation ? `${owner}:${conversation}` : "";
		const entry = scope ? getDraft(scope) : { text: "", quote: undefined, unsentVoice: undefined };
		return {
			text: entry.text,
			files: [],
			revision: 0,
			bindings: [],
			skillIds: [],
			quote: entry.quote,
			readingQuote: entry.readingQuote,
			setReadingQuote: (readingQuote?: ReadingQuote) => {
				mocks.drafts.set(scope, { ...getDraft(scope), readingQuote });
			},
			unsentVoice: entry.unsentVoice,
			loaded: Boolean(scope),
			reloadSnapshot: { key: scope, value: { text: entry.text, files: [], revision: 0 }, loaded: Boolean(scope) },
			preserveBeforeReload: async () => true,
			canDiscardDraft: () => true,
			error: "",
			sending: false,
			setText: (text: string) => {
				mocks.setTextSpy(scope, text);
				if (scope) {
					const current = getDraft(scope);
					mocks.drafts.set(scope, { ...current, text });
					notifyDrafts();
					setVersion((v) => v + 1);
				}
			},
			setQuote: (quote?: DraftQuote, sentQuoteId?: string) => {
				mocks.setQuoteSpy(scope, quote, sentQuoteId);
				if (!scope) return;
				const current = getDraft(scope);
				if (sentQuoteId && current.quote?.replyTo.id !== sentQuoteId) return;
				mocks.drafts.set(scope, { ...current, quote });
				notifyDrafts();
				setVersion((v) => v + 1);
			},
			setUnsentVoice: async (unsentVoice?: UnsentVoice) => {
				mocks.setUnsentVoiceSpy(scope, unsentVoice);
				if (!scope) return;
				const current = getDraft(scope);
				mocks.drafts.set(scope, { ...current, unsentVoice });
				notifyDrafts();
				setVersion((v) => v + 1);
			},
			acceptCompletion: vi.fn(),
			appendText: vi.fn(),
			addFiles: vi.fn(),
			uploadDirectFile: vi.fn(),
			toggleOriginal: vi.fn(),
			removeFile: vi.fn(),
			submit: vi.fn(),
			cancelSend: vi.fn(),
		};
	},
}));

function makeConversation(id: string, personId = "p1"): Conversation {
	return {
		id,
		kind: "direct",
		isPrimary: id === "conv-a",
		title: id,
		unreadCount: 0,
		pinned: false,
		muted: false,
		createdAt: "2026-12-01T00:00:00Z",
		updatedAt: "2026-12-01T00:00:00Z",
		members: [
			{ memberId: personId, kind: "person", displayName: "Me", role: "member", joinedAt: "2026-12-01T00:00:00Z" },
			{ memberId: "bot-1", kind: "bot", displayName: "Bot", role: "member", joinedAt: "2026-12-01T00:00:00Z" },
		],
	} as unknown as Conversation;
}

function makeQuote(id: string, snippet = `snippet-${id}`): DraftQuote {
	return {
		replyTo: { id, senderId: "bot-1", senderKind: "bot", senderName: "Bot", snippet, type: "text" },
		senderName: "Bot",
	} as unknown as DraftQuote;
}

function makeMeeting(conversationId: string, meetingId: string | null) {
	return {
		active: meetingId ? { id: `client-${meetingId}`, conversationId } : undefined,
		live: { meetingId },
		recorder: { state: { recordings: [] }, busy: false },
	} as unknown as ReturnType<typeof useFrameMeeting>;
}

function VoiceHarness({
	personId,
	conversation,
	meeting,
	task = null,
	focus,
	onOuterVoiceActivity,
}: {
	personId: string;
	conversation: Conversation;
	meeting: ReturnType<typeof useFrameMeeting>;
	task?: string | null;
	focus?: ItemFocus;
	onOuterVoiceActivity: (active: boolean) => void;
}) {
	const [i18n] = useState(() => createI18n("zh-CN"));
	const chat = useFrameChat({
		localContext: null,
		meeting,
		personId,
		conversation,
		task,
		focus,
		onCreated: vi.fn(),
	});
	const group: ConversationGroupContext = {
		personId,
		bot: { id: "bot-1", kind: "bot", displayName: "Bot" } as ConversationGroupContext["bot"],
		contacts: [],
	};
	return (
		<I18nextProvider i18n={i18n}>
			<FrameComposer
				chat={chat}
				group={group}
				microphoneOccupied={false}
				onVoiceActivityChange={onOuterVoiceActivity}
				onAttachmentPanelChange={undefined}
				onMeeting={undefined}
				disconnected={false}
			/>
		</I18nextProvider>
	);
}

beforeEach(() => {
	mocks.enqueue.mockReset();
	mocks.interrupted.mockReset().mockResolvedValue(undefined);
	mocks.replay.mockReset().mockResolvedValue("本地文字");
	mocks.enqueue.mockResolvedValue(undefined);
	mocks.setQuoteSpy.mockReset();
	mocks.setTextSpy.mockReset();
	mocks.setUnsentVoiceSpy.mockReset();
	mocks.liveScene = null;
	mocks.local = false;
	mocks.startLocal.mockClear();
	mocks.drafts.clear();
	mocks.listeners.clear();
	mocks.captured.onVoiceActivityChange = undefined;
	mocks.captured.onSendVoice = undefined;
	mocks.captured.retry = undefined;
	mocks.captured.activityHistory = [];
});

async function runVoiceSend(spoken: Spoken) {
	const signal = new AbortController().signal;
	await act(async () => {
		mocks.captured.onVoiceActivityChange?.(false);
		await mocks.captured.onSendVoice?.(spoken, signal);
	});
}

test("a focused chat without a reply target keeps its draft read-only until the target arrives", () => {
	const props = {
		personId: "p1",
		conversation: makeConversation("conv-a"),
		meeting: makeMeeting("conv-a", null),
		onOuterVoiceActivity: vi.fn(),
	};
	const item = { id: "task", botMemberId: "bot-1" } as ItemDetail;
	const focus = { id: item.id, item, failed: false, retry: vi.fn() };
	getDraft("p1:conv-a:focus:task").text = "未发送文字";
	const { rerender } = render(<VoiceHarness {...props} focus={focus} />);
	expect(screen.getByRole("textbox")).toHaveAttribute("readonly");
	expect(screen.getByRole("textbox")).toHaveValue("未发送文字");
	const reply = { id: "reply", conversationId: "conv-a", type: "text", body: "原消息" } as Message;
	rerender(<VoiceHarness {...props} focus={{ ...focus, item: { ...item, relatedMessages: [reply] } }} />);
	expect(screen.getByRole("textbox")).not.toHaveAttribute("readonly");
	expect(screen.getByRole("textbox")).toHaveValue("未发送文字");
	rerender(<VoiceHarness {...props} />);
	expect(screen.getByRole("textbox")).not.toHaveAttribute("readonly");
});

describe("FrameComposer + useFrameChat voice context locking", () => {
	test.each(["conv-a", "conv-b"])(
		"a fresh spoken text in owner chat %s carries a transient location opportunity",
		async (id) => {
			const locationForSend = vi.fn((sameChat: () => boolean) => ({ active: sameChat, request: vi.fn() }));
			const props = {
				personId: "p1",
				conversation: makeConversation(id),
				meeting: { ...makeMeeting(id, null), locationForSend },
				onOuterVoiceActivity: vi.fn(),
			};
			const screen = render(<VoiceHarness {...props} />);
			act(() => mocks.captured.onVoiceActivityChange?.(true));
			await runVoiceSend({ text: "我现在在哪", nonce: "new-question" });
			expect(locationForSend).toHaveBeenCalledOnce();
			const opportunity = locationForSend.mock.results[0]?.value;
			expect(mocks.enqueue).toHaveBeenCalledWith(
				expect.objectContaining({ body: "我现在在哪" }),
				undefined,
				opportunity,
			);
			expect(opportunity.active()).toBe(true);
			screen.rerender(<VoiceHarness {...props} conversation={makeConversation("other")} />);
			expect(opportunity.active()).toBe(false);
		},
	);

	test.each(["group", "quote", "recording"])("a %s cannot request OS location from a send", async (kind) => {
		const locationForSend = vi.fn();
		const conversation = makeConversation("conv-a");
		if (kind === "group") conversation.kind = "group";
		if (kind === "quote") getDraft("p1:conv-a").quote = makeQuote("quoted");
		render(
			<VoiceHarness
				personId="p1"
				conversation={conversation}
				meeting={{ ...makeMeeting("conv-a", kind === "recording" ? "meeting" : null), locationForSend }}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);
		act(() => mocks.captured.onVoiceActivityChange?.(true));
		await runVoiceSend({ text: "我现在在哪", nonce: "new-question" });
		expect(mocks.enqueue).toHaveBeenCalledOnce();
		expect(locationForSend).not.toHaveBeenCalled();
	});

	test("a held text question only uses the reading selection locked for this owner", async () => {
		mocks.drafts.set("p1:conv-a", {
			text: "未发送文字",
			quote: undefined,
			unsentVoice: undefined,
			readingQuote: { label: "计划", text: "周五出发" },
		});
		render(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", null)}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);
		act(() => mocks.captured.onVoiceActivityChange?.(true));
		await runVoiceSend({ text: "几点", nonce: "question" });
		expect(mocks.enqueue.mock.calls[0]?.[0].body).toBe("【计划】周五出发\n几点");
		expect(getDraft("p1:conv-a").readingQuote).toBeUndefined();
		expect(getDraft("p1:conv-a").text).toBe("未发送文字");
	});
	test("locks quote and recording at start, sends after active=false, and keeps typed draft untouched", async () => {
		const outerActivity = vi.fn();
		const q1 = makeQuote("m1");
		mocks.drafts.set("p1:conv-a", { text: "我的未发文字草稿", quote: q1, unsentVoice: undefined });

		render(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", "rec-1")}
				onOuterVoiceActivity={outerActivity}
			/>,
		);

		act(() => mocks.captured.onVoiceActivityChange?.(true));
		expect(outerActivity).toHaveBeenCalledWith(true);

		await runVoiceSend({ text: "语音说的话", nonce: "v1" });
		expect(outerActivity).toHaveBeenLastCalledWith(false);

		expect(mocks.enqueue).toHaveBeenCalledTimes(1);
		const payload = mocks.enqueue.mock.calls[0]?.[0];
		expect(payload).toMatchObject({
			type: "text",
			body: "语音说的话",
			clientNonce: "v1",
			recordingId: "rec-1",
			replyToId: "m1",
		});
		expect(payload?.body).not.toContain("我的未发文字草稿");
		expect(mocks.drafts.get("p1:conv-a")?.text).toBe("我的未发文字草稿");
		expect(mocks.setTextSpy).not.toHaveBeenCalled();
	});

	test("blocks sending when conversation or account switches during recording", async () => {
		const outerActivity = vi.fn();
		mocks.drafts.set("p1:conv-a", { text: "A草稿", quote: makeQuote("m1"), unsentVoice: undefined });
		mocks.drafts.set("p1:conv-b", { text: "B草稿", quote: makeQuote("m2"), unsentVoice: undefined });

		const view = render(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", "rec-1")}
				onOuterVoiceActivity={outerActivity}
			/>,
		);

		act(() => mocks.captured.onVoiceActivityChange?.(true));

		view.rerender(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-b")}
				meeting={makeMeeting("conv-b", "rec-2")}
				onOuterVoiceActivity={outerActivity}
			/>,
		);

		await runVoiceSend({ text: "录给A的语音", nonce: "v-switch" });

		expect(mocks.enqueue).not.toHaveBeenCalled();
		expect(mocks.drafts.get("p1:conv-b")?.text).toBe("B草稿");
		expect(mocks.drafts.get("p1:conv-b")?.quote?.replyTo.id).toBe("m2");
		expect(mocks.drafts.get("p1:conv-b")?.unsentVoice).toBeUndefined();
		expect(mocks.setUnsentVoiceSpy).not.toHaveBeenCalled();
	});

	test("blocks sending when account switches during recording", async () => {
		mocks.drafts.set("p1:conv-a", { text: "A1草稿", quote: makeQuote("m1"), unsentVoice: undefined });
		mocks.drafts.set("p2:conv-a", { text: "A2草稿", quote: makeQuote("m2"), unsentVoice: undefined });

		const view = render(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a", "p1")}
				meeting={makeMeeting("conv-a", "rec-1")}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);

		act(() => mocks.captured.onVoiceActivityChange?.(true));

		view.rerender(
			<VoiceHarness
				personId="p2"
				conversation={makeConversation("conv-a", "p2")}
				meeting={makeMeeting("conv-a", "rec-1")}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);

		await runVoiceSend({ text: "录给p1的语音", nonce: "v-account" });

		expect(mocks.enqueue).not.toHaveBeenCalled();
		expect(mocks.drafts.get("p2:conv-a")?.text).toBe("A2草稿");
		expect(mocks.drafts.get("p2:conv-a")?.quote?.replyTo.id).toBe("m2");
		expect(mocks.drafts.get("p2:conv-a")?.unsentVoice).toBeUndefined();
	});

	test("blocks sending even if destination leaves A for B and returns to A before send", async () => {
		const view = render(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", "rec-1")}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);

		act(() => mocks.captured.onVoiceActivityChange?.(true));

		view.rerender(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-b")}
				meeting={makeMeeting("conv-b", "rec-1")}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);
		view.rerender(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", "rec-1")}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);

		await runVoiceSend({ text: "往返切换的语音", nonce: "v-bounce" });
		expect(mocks.enqueue).not.toHaveBeenCalled();
	});

	test("clears implicit quote binding when quote changes in same conversation and keeps new quote", async () => {
		const q1 = makeQuote("m1");
		const q2 = makeQuote("m2");
		mocks.drafts.set("p1:conv-a", { text: "原有文字", quote: q1, unsentVoice: undefined });

		const view = render(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", "rec-1")}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);

		act(() => mocks.captured.onVoiceActivityChange?.(true));

		mocks.drafts.set("p1:conv-a", { text: "原有文字", quote: q2, unsentVoice: undefined });
		view.rerender(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", "rec-1")}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);

		await runVoiceSend({ text: "语音内容", nonce: "v-quote-change" });

		expect(mocks.enqueue).toHaveBeenCalledTimes(1);
		const payload = mocks.enqueue.mock.calls[0]?.[0];
		expect(payload).toMatchObject({ type: "text", body: "语音内容", recordingId: "rec-1" });
		expect(payload?.replyToId).toBeUndefined();
		expect(payload?.replyTo).toBeUndefined();
		expect(mocks.drafts.get("p1:conv-a")?.quote?.replyTo.id).toBe("m2");
		expect(mocks.drafts.get("p1:conv-a")?.text).toBe("原有文字");
	});

	test("an interruption keeps audio local until explicit send and the bot transcribes it", async () => {
		mocks.drafts.set("p1:conv-a", { text: "保留草稿", quote: undefined, unsentVoice: undefined });
		render(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", "rec-1")}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);
		act(() => mocks.captured.onVoiceActivityChange?.(true));
		await runVoiceSend({ parts: [new Blob([new Uint8Array(6400)])], audioOnly: true, nonce: "audio" });
		expect(mocks.enqueue).not.toHaveBeenCalled();
		expect(mocks.interrupted).toHaveBeenCalledWith(
			"conv-a",
			expect.objectContaining({
				type: "voice",
				body: "",
				voice: { durationMs: 200, transcribe: true },
				clientNonce: "audio",
				recordingId: "rec-1",
			}),
		);
		expect(getDraft("p1:conv-a").unsentVoice).toBeUndefined();
		expect(mocks.drafts.get("p1:conv-a")?.text).toBe("保留草稿");
	});

	test("an interrupted recording stays with the original chat after navigation", async () => {
		const props = { personId: "p1", meeting: makeMeeting("conv-a", null), onOuterVoiceActivity: vi.fn() };
		const view = render(<VoiceHarness {...props} conversation={makeConversation("conv-a")} />);
		act(() => mocks.captured.onVoiceActivityChange?.(true));
		view.rerender(<VoiceHarness {...props} conversation={makeConversation("conv-b")} />);
		await runVoiceSend({ parts: [new Blob([new Uint8Array(6400)])], audioOnly: true, nonce: "recovered" });
		expect(mocks.interrupted).toHaveBeenCalledWith("conv-a", expect.objectContaining({ clientNonce: "recovered" }));
		expect(getDraft("p1:conv-b").unsentVoice).toBeUndefined();
		expect(mocks.enqueue).not.toHaveBeenCalled();
	});

	test("a text-only local task keeps the original recording for transcription instead of sending an empty prompt", async () => {
		mocks.local = true;
		render(
			<VoiceHarness
				task="new"
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", null)}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);
		act(() => mocks.captured.onVoiceActivityChange?.(true));
		await runVoiceSend({ parts: [new Blob([new Uint8Array(6400)])], nonce: "local" });
		expect(mocks.startLocal).not.toHaveBeenCalled();
		expect(screen.getByRole("button", { name: /^播放语音/ })).toBeVisible();
		mocks.replay.mockRejectedValueOnce(new Error("offline"));
		fireEvent.click(screen.getByRole("button", { name: "retry-voice" }));
		await waitFor(() => expect(mocks.replay).toHaveBeenCalledOnce());
		expect(mocks.startLocal).not.toHaveBeenCalled();
		fireEvent.click(await screen.findByRole("button", { name: "retry-voice" }));
		await waitFor(() => expect(mocks.startLocal).toHaveBeenCalledWith("本地文字"));
	});

	test("a saved recording from an older client remains playable and uses the original nonce on retries", async () => {
		getDraft("p1:conv-a").unsentVoice = {
			spoken: { nonce: "legacy", parts: [new Blob([new Uint8Array(6400)])], audioOnly: true },
			quote: undefined,
			recordingId: null,
		};
		mocks.enqueue.mockRejectedValueOnce(new Error("offline"));
		render(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", null)}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);
		expect(screen.getByRole("button", { name: /^播放语音/ })).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "retry-voice" }));
		await waitFor(() => expect(mocks.enqueue).toHaveBeenCalledOnce());
		fireEvent.click(await screen.findByRole("button", { name: "retry-voice" }));
		await waitFor(() => expect(getDraft("p1:conv-a").unsentVoice).toBeUndefined());
		expect(mocks.enqueue).toHaveBeenCalledTimes(2);
		for (const [input] of mocks.enqueue.mock.calls)
			expect(input).toMatchObject({ clientNonce: "legacy", voice: { transcribe: true } });
	});

	test("a mixed group never receives raw audio automatically", async () => {
		const conversation = makeConversation("conv-a");
		conversation.kind = "group";
		render(
			<VoiceHarness
				personId="p1"
				conversation={conversation}
				meeting={makeMeeting("conv-a", null)}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);
		act(() => mocks.captured.onVoiceActivityChange?.(true));
		await runVoiceSend({ parts: [new Blob([new Uint8Array(6400)])], nonce: "group" });
		expect(mocks.enqueue).not.toHaveBeenCalled();
		expect(mocks.interrupted).toHaveBeenCalledWith("conv-a", expect.objectContaining({ clientNonce: "group" }));
	});

	test("clears implicit recording binding when recording changes in same conversation", async () => {
		const q1 = makeQuote("m1");
		mocks.drafts.set("p1:conv-a", { text: "保留草稿", quote: q1, unsentVoice: undefined });

		const view = render(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", "rec-1")}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);

		act(() => mocks.captured.onVoiceActivityChange?.(true));

		view.rerender(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", "rec-2")}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);

		await runVoiceSend({ parts: [new Blob([new Uint8Array(6400)])], nonce: "v-audio" });

		expect(mocks.enqueue).toHaveBeenCalledTimes(1);
		const payload = mocks.enqueue.mock.calls[0]?.[0];
		expect(payload).toMatchObject({
			type: "voice",
			body: "",
			clientNonce: "v-audio",
			recordingId: null,
			replyToId: "m1",
		});
		expect(mocks.drafts.get("p1:conv-a")?.text).toBe("保留草稿");
	});

	test("preserves resolved voice bindings across failure and retry without rebinding to newer context", async () => {
		const q1 = makeQuote("m1");
		const q2 = makeQuote("m2");
		const q3 = makeQuote("m3");
		mocks.drafts.set("p1:conv-a", { text: "草稿不动", quote: q1, unsentVoice: undefined });
		mocks.enqueue.mockRejectedValueOnce(new Error("network_down"));

		const view = render(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", "rec-1")}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);

		act(() => mocks.captured.onVoiceActivityChange?.(true));

		mocks.drafts.set("p1:conv-a", { text: "草稿不动", quote: q2, unsentVoice: undefined });
		view.rerender(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", "rec-1")}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);

		await runVoiceSend({ text: "待重试语音", nonce: "v-retry" });
		const saved = mocks.drafts.get("p1:conv-a")?.unsentVoice;
		expect(saved).toEqual({
			spoken: { text: "待重试语音", nonce: "v-retry" },
			quote: undefined,
			recordingId: "rec-1",
		});

		mocks.drafts.set("p1:conv-a", { text: "草稿不动", quote: q3, unsentVoice: saved });
		view.rerender(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", "rec-3")}
				onOuterVoiceActivity={vi.fn()}
			/>,
		);

		mocks.enqueue.mockResolvedValueOnce(undefined);
		fireEvent.click(screen.getByRole("button", { name: "retry-voice" }));
		await waitFor(() => expect(mocks.enqueue).toHaveBeenCalledTimes(2));

		const retryPayload = mocks.enqueue.mock.calls[1]?.[0];
		expect(retryPayload).toMatchObject({
			type: "text",
			body: "待重试语音",
			clientNonce: "v-retry",
			recordingId: "rec-1",
		});
		expect(retryPayload?.replyToId).toBeUndefined();
		expect(mocks.drafts.get("p1:conv-a")?.text).toBe("草稿不动");
	});

	test("keeps the first lock on duplicate active=true and preserves stable activity callback identity", async () => {
		const outerActivity = vi.fn();
		const q1 = makeQuote("m1");
		const q2 = makeQuote("m2");
		mocks.drafts.set("p1:conv-a", { text: "", quote: q1, unsentVoice: undefined });

		const view = render(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", "rec-1")}
				onOuterVoiceActivity={outerActivity}
			/>,
		);
		const firstCallback = mocks.captured.activityHistory[0];

		act(() => mocks.captured.onVoiceActivityChange?.(true));
		mocks.drafts.set("p1:conv-a", { text: "", quote: q2, unsentVoice: undefined });
		view.rerender(
			<VoiceHarness
				personId="p1"
				conversation={makeConversation("conv-a")}
				meeting={makeMeeting("conv-a", "rec-1")}
				onOuterVoiceActivity={outerActivity}
			/>,
		);
		expect(mocks.captured.activityHistory.at(-1)).toBe(firstCallback);

		act(() => mocks.captured.onVoiceActivityChange?.(true));
		await runVoiceSend({ text: "重复触发测试", nonce: "v-dup" });

		const payload = mocks.enqueue.mock.calls[0]?.[0];
		expect(payload?.replyToId).toBeUndefined();
		expect(payload?.recordingId).toBe("rec-1");
	});
});
