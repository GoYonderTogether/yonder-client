// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render } from "@testing-library/react";
import type { Conversation, Member } from "@yonder/protocol";
import { type CachedMessage, chatCacheGeneration } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { type AttachmentActions, AttachmentDecision, type AttachmentRequest } from "./attachment-decision.tsx";
import * as messageActions from "./conversation-message-menu-rows.tsx";
import { ConversationMessages } from "./conversation-messages.tsx";
import { messageJumpTarget } from "./message-jump-target.ts";
import { quotaTurns } from "./quota-turns.ts";
import { VoiceMessage } from "./voice-message.tsx";

vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useConnectors: () => ({ data: { items: [] } }),
	useWatches: () => ({ isSuccess: false }),
	useDevices: () => ({ data: { items: [] } }),
}));

vi.mock("../lib/use-native-file-open.ts", () => ({ useNativeFileOpen: () => vi.fn() }));

vi.mock("../preview/use-attachment-blob.ts", () => {
	const state = {
		load: vi.fn(),
		loadCached: vi.fn(),
		loadPrefix: vi.fn(),
		loading: false,
		error: false,
		cacheError: false,
	};
	return { useAttachmentBlob: () => state };
});

const person: Member = {
	id: "self",
	kind: "person",
	handle: "myself",
	displayName: "本人",
	avatarUrl: "/files/self.svg",
	bio: null,
	ownerId: null,
	isDefault: false,
	createdAt: "2026-11-15T00:00:00Z",
	version: 1,
};
const bot: Member = {
	...person,
	id: "bot",
	kind: "bot",
	handle: "mybot",
	displayName: "现有 BOT",
	avatarUrl: null,
	ownerId: "self",
	isDefault: true,
};
const conversation: Conversation = {
	id: "group",
	kind: "group",
	title: "测试群",
	members: [
		{ memberId: "alice", kind: "person", handle: "alice", displayName: "真实成员甲", avatarUrl: "/files/alice.svg" },
		{
			memberId: "bob",
			kind: "person",
			handle: "bob",
			displayName: "真实成员乙很长很长的完整名称",
			avatarUrl: null,
			avatarColor: "2",
		},
		{
			memberId: person.id,
			kind: person.kind,
			handle: person.handle,
			displayName: person.displayName,
			avatarUrl: person.avatarUrl,
		},
	],
	lastMessageAt: null,
	unreadCount: 0,
	pinned: false,
	version: 1,
};
function message(id: string, senderId: string, extra: Partial<CachedMessage> = {}): CachedMessage {
	return {
		id,
		conversationId: conversation.id,
		senderId,
		senderKind: "person",
		type: "text",
		body: `正文 ${id}`,
		streaming: false,
		attachments: [],
		replyToId: null,
		createdAt: "2026-11-15T00:00:00Z",
		editedAt: null,
		version: 1,
		...extra,
	};
}
const props = {
	conversation,
	person,
	bot,
	contacts: [] as Member[],
	hasFullHistory: false,
	disconnected: false,
	onResend: vi.fn(),
	onRetry: vi.fn(),
	onOpenMeeting: vi.fn(),
	retrying: false,
};
function view(
	items: CachedMessage[],
	overrides: Partial<typeof props> & { attachmentActions?: AttachmentActions } = {},
) {
	return (
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<ConversationMessages {...props} {...overrides} items={items} />
		</I18nextProvider>
	);
}

test("only separates loaded neighbors across midnight or after five minutes of quiet", () => {
	vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
	try {
		vi.setSystemTime(new Date(2026, 10, 19, 12));
		const at = (id: string, day: number, hour: number, minute: number) =>
			message(id, "alice", { createdAt: new Date(2026, 10, day, hour, minute).toISOString() });
		const items = [
			at("a", 18, 18, 40),
			at("next", 18, 18, 41),
			at("b", 18, 23, 59),
			at("c", 19, 0, 2),
			at("d", 19, 2, 47),
			at("e", 19, 2, 51),
			at("f", 19, 2, 56),
		];
		const { container, rerender } = render(view(items.slice(0, 1)));
		const labels = () => [...container.querySelectorAll("time")].map((line) => line.textContent);
		expect(labels()).toEqual([]);
		rerender(view(items.slice(0, 2)));
		expect(labels()).toEqual([]);
		rerender(view(items));
		const expected = ["11月18日 周三 23:59", "今天 00:02", "今天 02:47", "今天 02:56"];
		expect(labels()).toEqual(expected);
		expect(
			[...container.querySelectorAll("[data-message-run]")].map((run) => run.querySelectorAll("article").length),
		).toEqual([2, 1, 1, 2, 1]);
		rerender(view([at("older", 18, 18, 39), ...items]));
		expect(labels()).toEqual(expected);
		rerender(view([at("older", 18, 18, 35), ...items]));
		expect(labels()).toEqual(["11月18日 周三 18:40", ...expected]);
	} finally {
		vi.useRealTimers();
	}
});

test("adds a top time only for a known first message after five minutes", () => {
	vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
	try {
		const sentAt = new Date(2026, 10, 19, 14);
		vi.setSystemTime(sentAt.getTime() + 299_999);
		const items = [message("first", "alice", { createdAt: sentAt.toISOString() })];
		const { container, rerender } = render(view(items, { hasFullHistory: true }));
		const label = () => container.querySelector("time");
		expect(label()).toBeNull();
		act(() => vi.advanceTimersByTime(1));
		expect(label()?.textContent).toBe("5 分钟前");
		act(() => vi.advanceTimersByTime(300_000));
		expect(label()?.textContent).toBe("今天 14:00");
		rerender(view(items));
		expect(label()).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

test("updates recent time labels at the two- and ten-minute boundaries", () => {
	vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
	try {
		const sentAt = new Date(2026, 10, 18, 23, 58, 30);
		vi.setSystemTime(sentAt.getTime() + 119_999);
		const item = message("recent", "alice", { createdAt: sentAt.toISOString() });
		const older = message("older", "alice", { createdAt: new Date(2026, 10, 18, 23, 50).toISOString() });
		const { container } = render(view([older, item]));
		const label = () => container.querySelector("time")?.textContent;
		expect(label()).toBe("刚刚");
		act(() => vi.advanceTimersByTime(1));
		expect(label()).toBe("2 分钟前");
		for (let minute = 3; minute < 10; minute++) {
			act(() => vi.advanceTimersByTime(60_000));
			expect(label()).toBe(`${minute} 分钟前`);
		}
		act(() => vi.advanceTimersByTime(59_999));
		expect(label()).toBe("9 分钟前");
		act(() => vi.advanceTimersByTime(1));
		expect(label()).toBe("11月18日 周三 23:58");
	} finally {
		vi.useRealTimers();
	}
});

test("updates today's time label at local midnight without moving existing dividers", () => {
	vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
	try {
		vi.setSystemTime(new Date(2026, 10, 19, 23, 59, 59, 999));
		const { container } = render(
			view([
				message("first", "alice", { createdAt: new Date(2026, 10, 18, 18).toISOString() }),
				message("older", "alice", { createdAt: new Date(2026, 10, 18, 18, 30).toISOString() }),
				message("today", "alice", { createdAt: new Date(2026, 10, 19, 23, 30).toISOString() }),
			]),
		);
		const [older, today] = [...container.querySelectorAll("time")];
		expect(older?.textContent).toBe("11月18日 周三 18:30");
		expect(today?.textContent).toBe("今天 23:30");
		act(() => vi.advanceTimersByTime(1));
		const labels = container.querySelectorAll("time");
		expect(labels).toHaveLength(2);
		expect(labels[0]).toBe(older);
		expect(labels[1]).toBe(today);
		expect(older?.textContent).toBe("11月18日 周三 18:30");
		expect(today?.textContent).toBe("11月19日 周四 23:30");
	} finally {
		vi.useRealTimers();
	}
});

test("adjacent sender runs keep one side avatar and a name above the message column, preserving real member fields", () => {
	const items = ["alice", "alice", "bob", "alice", "alice", "self", "self"].map((sender, index) =>
		message(String(index), sender),
	);
	const { container, rerender } = render(view(items));
	const runs = container.querySelectorAll("[data-message-run]");
	expect([...runs].map((run) => run.getAttribute("data-message-run"))).toEqual(["alice", "bob", "alice", "self"]);
	expect([...container.querySelectorAll("[data-message-sender-name]")].map((name) => name.textContent)).toEqual([
		"真实成员甲",
		"真实成员乙很长很长的完整名称",
		"真实成员甲",
		"本人",
	]);
	expect(container.querySelectorAll("[data-message-sender-header]")).toHaveLength(4);
	expect(container.querySelectorAll("article[data-message-id]")).toHaveLength(7);
	expect(container.querySelectorAll(".message-bubble")).toHaveLength(7);
	for (const run of runs) {
		const name = run.querySelector("[data-message-sender-name]");
		const avatar = run.querySelector("[data-message-sender-avatar]");
		const messages = run.querySelector(".message-run-messages");
		expect(avatar?.parentElement).toBe(run);
		expect(name?.closest(".message-run-messages")).toBe(messages);
		expect(name?.compareDocumentPosition(run.querySelector("article") as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
		expect(run.querySelector("[data-message-sender-header]")?.contains(avatar)).toBe(false);
	}
	expect(runs[0]?.querySelector("img")?.getAttribute("src")).toBe("/files/alice.svg");
	expect(runs[1]?.querySelector("[data-message-sender-name]")?.getAttribute("title")).toBe(
		"真实成员乙很长很长的完整名称",
	);
	expect(runs[1]?.querySelector<HTMLElement>("[data-avatar-fallback]")?.style.backgroundColor).toBe(
		"var(--color-avatar-2-bg)",
	);
	expect(runs[3]?.getAttribute("data-run-sender")).toBe("self");
	expect(runs[3]?.querySelectorAll(".message-bubble-outgoing")).toHaveLength(2);
	const originalArticle = container.querySelector('[data-message-id="6"]');
	rerender(view([...items, message("7", "self")]));
	expect(container.querySelectorAll("[data-message-sender-header]")).toHaveLength(4);
	expect(container.querySelectorAll("[data-message-run]")[3]).toBe(runs[3]);
	expect(container.querySelector('[data-message-id="6"]')).toBe(originalArticle);
	rerender(view([message("older", "alice"), ...items]));
	expect(container.querySelectorAll("[data-message-sender-header]")).toHaveLength(4);
});

test("private text and attachment messages share one avatar per sender run without group names or attachment bubbles", () => {
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	const { container } = render(
		view(
			[
				message("1", "self"),
				message("2", "alice"),
				message("3", "alice", {
					body: "",
					attachments: [{ id: "file", kind: "file", name: "spec.pdf", mimeType: "application/pdf", size: 100 }],
				}),
				message("4", "alice"),
				message("5", "self"),
			],
			{
				conversation: { ...conversation, kind: "direct" },
			},
		),
	);
	expect(container.querySelectorAll("[data-message-sender-header], [data-message-sender-name]")).toHaveLength(0);
	expect(container.querySelectorAll("[data-message-sender-avatar]")).toHaveLength(3);
	const run = container.querySelector('[data-message-run="alice"]');
	expect(run?.querySelectorAll("article[data-message-id]")).toHaveLength(3);
	expect(run?.querySelectorAll("[data-message-sender-avatar]")).toHaveLength(1);
	expect(container.querySelectorAll(".message-bubble-outgoing")).toHaveLength(2);
	expect(container.querySelectorAll(".message-bubble-incoming")).toHaveLength(2);
	const attachment = container.querySelector('[data-message-id="3"] .message-attachments');
	expect(attachment).toBeTruthy();
	expect(attachment?.closest(".message-bubble")).toBeNull();
	expect(container.querySelector('[data-message-id="3"] .message-bubble')).toBeNull();
	vi.unstubAllGlobals();
});

test("grouping preserves streaming placeholders, quiet queued messages and failure actions", () => {
	const onResend = vi.fn(),
		onRetry = vi.fn();
	const failed = message("failed", "self", {
		sendFailed: true,
		clientNonce: "nonce",
	});
	const items = [
		message("stream", "alice", { body: null, streaming: true }),
		message("queued", "self", { pending: true, queuedLocally: true }),
		failed,
		message("run", "alice", {
			run: {
				id: "run",
				conversationId: conversation.id,
				messageId: "run",
				userMessageId: "original",
				status: "failed",
			},
		}),
		message("event-run", "alice", {
			run: {
				id: "event-run",
				conversationId: conversation.id,
				messageId: "event-run",
				userMessageId: "event",
				status: "failed",
				canRetry: false,
			},
		}),
	];
	const { container, getAllByRole, getByText, queryByText } = render(view(items, { onResend, onRetry }));
	expect(container.querySelector('[data-message-id="stream"] .message-bubble [role="status"]')?.textContent).toBe(
		"回复中…",
	);
	expect(getByText("正文 queued")).toBeVisible();
	expect(queryByText("发送中…")).not.toBeInTheDocument();
	// A failure is the chat's own line, not a caption inside the message: it carries the reply's id
	// and stands beside the run, with no reason code in it.
	const notice = container.querySelector('[data-message-id="event-run"][role="alert"]');
	expect(notice?.textContent?.trim()).toBe("这次没有回复");
	expect(notice?.hasAttribute("data-message-system")).toBe(true);
	expect(notice?.className).toContain("system-notice");
	for (const button of getAllByRole("button", { name: "重试" })) fireEvent.click(button);
	expect(onResend).toHaveBeenCalledExactlyOnceWith(failed);
	expect(onRetry).toHaveBeenCalledExactlyOnceWith("original");
});

test("only shows a group Bot's live run under my request and removes it when settled", () => {
	const request = (id: string, senderId: string, status: NonNullable<CachedMessage["run"]>["status"]) =>
		message(id, senderId, {
			run: { id: `run-${id}`, conversationId: conversation.id, messageId: id, userMessageId: id, status },
		});
	const other = request("other", "alice", "running");
	const ordinary = message("ordinary", "self", { body: "@真实成员甲 你可以吗？" });
	const items = (status: NonNullable<CachedMessage["run"]>["status"]) => [
		request("mine", "self", status),
		ordinary,
		other,
	];
	const { container, rerender, queryByRole, getByRole } = render(view(items("queued")));
	const status = () => container.querySelector('[data-message-id="mine"] [role="status"]');
	expect(status()?.textContent).toBe("等待助理回复…");
	expect(getByRole("status")).toBe(status());
	rerender(view(items("running")));
	expect(status()?.textContent).toBe("助理正在处理…");
	rerender(view(items("running"), { disconnected: true }));
	expect(status()?.textContent).toBe("回复状态待确认。");
	for (const ended of ["completed", "failed", "cancelled"] as const) {
		rerender(view(items(ended)));
		expect(queryByRole("status")).toBeNull();
		if (ended === "failed") expect(getByRole("alert")).toHaveTextContent("这次没有回复");
	}
	rerender(view(items("running"), { conversation: { ...conversation, kind: "direct" } }));
	expect(queryByRole("status")).toBeNull();
});

test("missing group members use existing person or Bot profiles and a localized unknown sender", () => {
	const { container } = render(
		view([message("1", "self"), message("2", "bot", { senderKind: "bot" }), message("3", "absent")], {
			conversation: { ...conversation, members: [] },
		}),
	);
	expect([...container.querySelectorAll("[data-message-sender-name]")].map((node) => node.textContent)).toEqual([
		"本人",
		"现有 BOT",
		"未知发送者",
	]);
	expect(container.querySelector('[data-message-run="self"] img')?.getAttribute("src")).toBe(person.avatarUrl);
	expect(
		container
			.querySelector('[data-message-run="bot"] [data-avatar-fallback]')
			?.classList.contains("rounded-[var(--radius-avatar-bot)]"),
	).toBe(true);
});

test("group names show a private responsibility for the viewer's Bot and AI for another person's Bot", () => {
	const other = { ...bot, id: "other-bot", ownerId: "alice", botRoleLabel: "Private note" };
	const { container } = render(
		view([message("1", bot.id, { senderKind: "bot" }), message("2", other.id, { senderKind: "bot" })], {
			bot: { ...bot, botRoleLabel: "安排日程" },
			contacts: [other],
		}),
	);
	expect([...container.querySelectorAll("[data-bot-label]")].map((node) => node.textContent)).toEqual(["主助理", "AI"]);
	expect([...container.querySelectorAll("[data-bot-duty]")].map((node) => node.textContent)).toEqual(["安排日程"]);
});

test("a sender's avatar opens their card, as in QQ and WeChat", () => {
	const onOpenMember = vi.fn();
	const view = render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<ConversationMessages {...props} items={[message("m1", "alice")]} onOpenMember={onOpenMember} />
		</I18nextProvider>,
	);
	fireEvent.click(view.getByRole("button", { name: "打开 真实成员甲 的资料" }));
	expect(onOpenMember).toHaveBeenCalledWith("alice");
	view.unmount();
});

test("a connector intake card is owner-side without reassigning the Bot or neighboring replies", () => {
	const items = [
		message("before-intake", bot.id, { senderKind: "bot" }),
		message("intake-card", bot.id, {
			senderKind: "bot",
			body: "",
			taskSession: { id: "calendar", title: "Apple Calendar" },
			clientNonce: "task-entry:connector-intake:apple-calendar",
		}),
		message("after-intake", bot.id, { senderKind: "bot" }),
		message("other-task", bot.id, {
			senderKind: "bot",
			body: "",
			taskSession: { id: "other", title: "Other" },
			clientNonce: "task-entry:opened-by-bot",
		}),
	];
	const onOpenMeeting = vi.fn();
	const { container, getByRole } = render(view(items, { onOpenMeeting }));
	const ownerPresentation = container.querySelector('[data-message-id="intake-card"]');
	expect(ownerPresentation?.getAttribute("data-message-sender")).toBe("self");
	expect(ownerPresentation?.closest("[data-message-run]")?.getAttribute("data-message-run")).toBe(bot.id);
	for (const id of ["before-intake", "after-intake", "other-task"])
		expect(container.querySelector(`[data-message-id="${id}"]`)?.getAttribute("data-message-sender")).toBe("other");
	fireEvent.click(getByRole("button", { name: /Apple Calendar/ }));
	expect(onOpenMeeting).toHaveBeenCalledWith("calendar");
});

test("the connector import card states the device and range, and opens its own session", () => {
	const onOpenMeeting = vi.fn();
	const { container, getByRole, getByText } = render(
		view(
			[
				message("import-card", bot.id, {
					senderKind: "bot",
					body: "",
					taskSession: { id: "cnv_import", title: "Apple Voice Memos" },
					connectorIntake: {
						connectorId: "apple-voice-memos",
						name: "Apple Voice Memos",
						deviceId: "dev_1",
						deviceName: "Studio Mac",
						window: { pastDays: 90, futureDays: 0 },
					},
				}),
			],
			{ onOpenMeeting },
		),
	);
	expect(getByText("Apple 语音备忘录")).toBeTruthy();
	expect(getByRole("button", { name: /Studio Mac/ })).toHaveTextContent("Studio Mac · 近 90 天");
	const card = container.querySelector("[data-connector-intake-card]");
	expect(card?.tagName).toBe("BUTTON");
	fireEvent.click(getByRole("button", { name: /Studio Mac/ }));
	expect(onOpenMeeting).toHaveBeenCalledWith("cnv_import");
});

test("a local recording offers one destination only after sync and preserves its transcript description", () => {
	const onOpenMeeting = vi.fn();
	const recording = message("local-note", person.id, {
		body: "",
		meeting: { id: "meeting-1", title: "Meeting", transcriptPreview: "Transcript preview" },
	});
	const { container, rerender, getByRole } = render(
		view([{ ...recording, recordingSync: "uploading" }], { onOpenMeeting }),
	);
	const pending = container.querySelector("[data-meeting-task-card]");
	expect(pending?.tagName).toBe("DIV");
	expect(pending?.querySelector('[role="status"]')).toBeTruthy();
	expect(pending?.querySelector("button")).toBeNull();
	rerender(view([recording], { onOpenMeeting }));
	const opened = getByRole("button", { name: /Meeting/, description: /Transcript preview/ });
	expect(opened).toHaveAttribute("data-meeting-task-card");
	fireEvent.click(opened);
	expect(onOpenMeeting).toHaveBeenCalledExactlyOnceWith("meeting-1");
});

test("an intake with no task session is a status without a navigation affordance", () => {
	const { container } = render(
		view([
			message("no-link", bot.id, {
				body: "",
				senderKind: "bot",
				connectorIntake: {
					connectorId: "apple-calendar",
					name: "Calendar",
					deviceId: "dev_x",
					deviceName: "Mac",
					window: { pastDays: 30, futureDays: 0 },
				},
			}),
		]),
	);
	const card = container.querySelector("[data-connector-intake-card]");
	expect(card?.tagName).toBe("DIV");
	expect(card?.querySelector('button:not([aria-haspopup="dialog"]),.interaction-card-marker')).toBeNull();
	expect(card?.querySelector('button[aria-haspopup="dialog"]')).toHaveTextContent("Mac");
});

test("a person message cannot mount an Agent card alongside its text", () => {
	const { container, getByText } = render(view([message("human", "alice", { cardId: "agc_untrusted" })]));
	expect(getByText("正文 human")).toBeVisible();
	expect(container.querySelector("[data-interaction-card]")).toBeNull();
});

test("task previews honour an explicit semantic icon and infer one for older titles", () => {
	const card = (id: string, taskSession: NonNullable<CachedMessage["taskSession"]>) =>
		message(id, bot.id, { senderKind: "bot", body: "", taskSession });
	const { container } = render(
		view([card("first", { id: "t1", title: "旅行", iconId: "coffee" }), card("second", { id: "t2", title: "旅行" })]),
	);
	expect(
		[...container.querySelectorAll("[data-task-icon]")].map((node) => node.getAttribute("data-task-icon")),
	).toEqual(["coffee", "travel"]);
});

test("a local draft plays every WAV part without a remote attachment or a server conversation", async () => {
	const decoded: number[] = [];
	let ended: (() => void) | undefined;
	class Audio {
		state = "running";
		async resume() {}
		async close() {}
		createBufferSource() {
			return {
				connect() {},
				onended: undefined as (() => void) | undefined,
				start() {
					ended = this.onended;
				},
			};
		}
		async decodeAudioData(data: ArrayBuffer) {
			decoded.push(...new Uint8Array(data));
			return {};
		}
	}
	vi.stubGlobal("AudioContext", Audio);
	vi.stubGlobal("OfflineAudioContext", Audio);
	try {
		const parts = [1, 2].map((value) =>
			Object.assign(new Blob(), { arrayBuffer: async () => new Uint8Array([value]).buffer }),
		);
		const view = render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<VoiceMessage
					attachment={{ id: "local", kind: "audio", mimeType: "audio/wav", size: 1, name: "voice.wav" }}
					localParts={parts}
					durationMs={255254}
					self
				/>
			</I18nextProvider>,
		);
		const button = view.getByRole("button", { name: "播放语音 · 4:15" });
		await act(async () => {
			fireEvent.click(button);
		});
		expect(decoded).toEqual([1]);
		await act(async () => {
			ended?.();
		});
		expect(decoded).toEqual([1, 2]);
		await act(async () => {
			ended?.();
		});
		expect(button).toHaveAttribute("data-voice-state", "idle");
	} finally {
		vi.unstubAllGlobals();
	}
});

test("chat voice uses one icon and a duration that grows with the clip, keeping record progress separate", () => {
	const attachment = { id: "a", kind: "audio" as const, name: "voice.wav", size: 50, mimeType: "audio/wav" };
	const items = [1400, 10_000, 255_254].map((durationMs, index) =>
		message(String(index), index === 1 ? "alice" : person.id, {
			body: "",
			voice: { durationMs },
			attachments: [attachment],
		}),
	);
	const screen = render(view(items));
	const clips = ["1″", "10″", "4:15"].map((duration) => {
		const button = screen.getByRole("button", { name: `播放语音 · ${duration}` });
		expect(button.querySelectorAll("svg")).toHaveLength(1);
		expect(button.textContent).toBe(duration);
		expect(button.style.width).toContain("50vw");
		return parseFloat(button.style.width.slice(4));
	});
	expect(clips[1]).toBeGreaterThan(clips[0] ?? 0);
	expect(clips[2]).toBeGreaterThan(clips[1] ?? 0);
	screen.rerender(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<VoiceMessage self attachment={attachment} durationMs={10_000} showProgress />
		</I18nextProvider>,
	);
	const record = screen.getByRole("button");
	expect(record.style.width).toBe("");
	expect(record.querySelector(".record-wave")).toBeTruthy();
	expect(record.textContent).toBe("00:10");
});

test("voice transcription retries the accepted message and its completed text replaces the clip", () => {
	const failed = message("voice-1", person.id, {
		body: "",
		voice: { durationMs: 1400, transcription: "failed" },
		attachments: [{ id: "a", kind: "audio", name: "voice.wav", size: 50, mimeType: "audio/wav" }],
	});
	const onRetry = vi.fn();
	const onResend = vi.fn();
	const notice = message("run", bot.id, {
		senderKind: "bot",
		body: "",
		run: {
			id: "run",
			conversationId: conversation.id,
			messageId: "run",
			userMessageId: failed.id,
			status: "failed",
			failureReason: "speech_no_text",
		},
	});
	const screen = render(view([failed, notice], { onRetry, onResend }));
	expect(screen.queryByRole("alert")).toBeNull();
	expect(screen.queryByText(/转写失败|重试转写/)).toBeNull();
	const retry = screen.getByRole("button", { name: "重试转写" });
	expect(retry).toHaveAttribute("data-retry-voice");
	expect(retry.textContent).toBe("");
	expect(screen.container.querySelectorAll("[data-retry-voice]")).toHaveLength(1);
	expect(screen.getByRole("button", { name: "播放语音 · 1″" })).toHaveTextContent("1″");
	fireEvent.click(retry);
	expect(onRetry).toHaveBeenCalledWith(failed.id);
	expect(onResend).not.toHaveBeenCalled();
	screen.rerender(view([{ ...failed, voice: { durationMs: 255254, transcription: "pending" } }]));
	expect(screen.queryByText(/转写/)).toBeNull();
	expect(screen.getByRole("button", { name: "播放语音 · 4:15" })).toHaveTextContent("4:15");
	expect(screen.queryByRole("button", { name: "重试转写" })).toBeNull();
	screen.rerender(
		view([{ ...failed, body: "已完成识别", voice: { durationMs: 1400, transcription: "completed" } }, notice]),
	);
	expect(screen.queryByRole("alert")).toBeNull();
	expect(screen.getByText("已完成识别")).toBeVisible();
	expect(screen.queryByRole("button", { name: /^(播放语音|重试转写)/ })).toBeNull();
});
test.each(["group", "visitor", "host"] as const)("only exposes visible same-conversation references to %s", (role) => {
	const items = [
		message("visible", "bob"),
		message("removed", "bob", { recalled: { at: "2026-11-15T00:00:00Z", by: "sender" } }),
		message("reply", "alice", {
			body: "[allowed](https://yonderbot.net/open/chat/group/visible) [hidden](https://yonderbot.net/open/chat/group/removed) [private](https://yonderbot.net/open/chat/other/visible) [audio](https://yonderbot.net/open/recording/mtg_0123456789ABCDEFGHJKMNPQRS/1000)",
		}),
	];
	const { container } = render(
		view(items, {
			conversation:
				role === "group"
					? conversation
					: {
							...conversation,
							kind: "direct",
							visit: { id: "v", role, state: "open", trialSent: 0, trialLimit: 1, botId: "bot" },
						},
		}),
	);
	const links = container.querySelectorAll('a[href^="https://yonderbot.net/"]');
	expect(Array.from(links, (a) => a.textContent)).toEqual(["allowed"]);
});

test("an old option retry can only send its own answer while the original card remains open", () => {
	const onResend = vi.fn(),
		onChooseOption = vi.fn();
	const question = message("q1", "bot", { options: ["周五", "周六"] });
	const failed = message("temp_reply", "self", { sendFailed: true, clientNonce: "option:q1", body: "周五" });
	const show = (items: CachedMessage[], disconnected = false) => (
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<ConversationMessages
				{...props}
				items={items}
				disconnected={disconnected}
				onResend={onResend}
				onChooseOption={onChooseOption}
			/>
		</I18nextProvider>
	);
	const { getByRole, queryByRole, rerender } = render(show([question, failed]));
	const retry = { name: "重试" };
	fireEvent.click(getByRole("button", retry));
	expect(onResend).toHaveBeenCalledExactlyOnceWith(failed);
	expect(onChooseOption).not.toHaveBeenCalled();
	for (const items of [
		[question, failed, { ...question, id: "q2" }],
		[question, failed, { ...failed, id: "saved", sendFailed: false }],
		[question, { ...failed, senderId: "alice" }],
		[question, { ...failed, conversationId: "other" }],
		[failed],
	]) {
		rerender(show(items));
		expect(queryByRole("button", retry)).toBeNull();
	}
	rerender(show([question, failed], true));
	expect(queryByRole("button", retry)).toBeNull();
});

test("my failed send has one retry beside its original content, never on another sender or without a nonce", () => {
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	try {
		const onResend = vi.fn();
		const attachment = { id: "local", kind: "file" as const, name: "plan.pdf", mimeType: "application/pdf", size: 10 };
		const failed = message("temp_own", person.id, {
			sendFailed: true,
			queuedLocally: true,
			clientNonce: "own",
			attachments: [attachment, { ...attachment, id: "local2" }],
		});
		const screen = render(view([failed], { onResend }));
		for (const body of ["", "正文"]) {
			const item = { ...failed, body };
			screen.rerender(view([item], { onResend }));
			const retry = screen.getByRole("button", { name: "重试" });
			expect(retry.querySelector("svg")).toBeTruthy();
			expect(retry.textContent).toBe("");
			expect(screen.queryByText("消息没有发出")).toBeNull();
			expect(screen.container.querySelector(".message-attachments")).toBeVisible();
			fireEvent.click(retry);
			expect(onResend).toHaveBeenLastCalledWith(item);
		}
		for (const invalid of [{ senderId: "alice" }, { senderKind: "bot" as const }, { clientNonce: "" }]) {
			screen.rerender(view([{ ...failed, ...invalid }], { onResend }));
			expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
		}
	} finally {
		vi.unstubAllGlobals();
	}
});

test("voice handoff retry remains separate from transcription and from a completed transcript", () => {
	const onRetry = vi.fn();
	const onResend = vi.fn();
	const failed = message("temp_clip", person.id, {
		body: "",
		voice: { durationMs: 1400, transcription: "failed" },
		attachments: [{ id: "a", kind: "audio", name: "voice.wav", size: 50, mimeType: "audio/wav" }],
		clientNonce: "clip",
		sendFailed: true,
	});
	const screen = render(view([failed], { onRetry, onResend }));
	expect(screen.queryByRole("button", { name: "重试转写" })).toBeNull();
	expect(screen.container.querySelectorAll("[data-retry-voice]")).toHaveLength(1);
	expect(screen.queryByRole("alert")).toBeNull();
	expect(screen.queryByRole("status")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "语音未发送，点击重试" }));
	expect(onResend).toHaveBeenCalledExactlyOnceWith(failed);
	expect(onRetry).not.toHaveBeenCalled();
	screen.rerender(
		view([{ ...failed, voice: { durationMs: 1400 }, pending: true, sendFailed: false }], { onResend, onRetry }),
	);
	expect(screen.queryByRole("status")).toBeNull();
	expect(screen.getByRole("button", { name: "播放语音 · 1″" })).toBeVisible();
	expect(screen.container.querySelector("[data-retry-voice]")).toBeNull();
	const transcript = { ...failed, body: "正文", voice: { durationMs: 1400, transcription: "completed" as const } };
	screen.rerender(view([transcript], { onRetry, onResend }));
	expect(screen.getByText("正文")).toBeVisible();
	expect(screen.getByRole("button", { name: "语音未发送，点击重试" })).toBeVisible();
	screen.rerender(view([{ ...transcript, sendFailed: false }], { onRetry, onResend }));
	expect(screen.queryByRole("button", { name: /重试/ })).toBeNull();
});

const photo = { id: "photo", kind: "image" as const, name: "a.png", mimeType: "image/png", size: 10 };
const failedPhoto = message("temp_picture", "self", {
	clientNonce: "picture",
	queuedLocally: true,
	sendFailed: true,
	body: "",
	attachments: [photo],
});
const choice = {
	generation: chatCacheGeneration(),
	owner: "self",
	conversation: "group",
	nonce: "picture",
	createdAt: failedPhoto.createdAt,
	following: [] as string[],
	canDiscardAll: true,
	label: "a.png",
	nextLabel: "",
};

test("opening a failed attachment is read-only and deletion requires a verified isolated refusal", async () => {
	const remove = vi.fn(),
		onResend = vi.fn();
	for (const review of [undefined, { ...choice, following: ["next"] }, { ...choice, owner: "alice" }, choice]) {
		const reviewQueued = vi.fn(async () => review);
		const screen = render(view([failedPhoto], { onResend, attachmentActions: { reviewQueued, remove } }));
		const tile = screen.getByRole("button", { name: /a\.png/ });
		await act(async () => {
			fireEvent.contextMenu(tile);
		});
		expect(reviewQueued).toHaveBeenCalledExactlyOnceWith("picture");
		expect(screen.getByRole("menuitem", { name: "查看图片" })).toBeVisible();
		const resend = screen.getByRole("menuitem", { name: "重新发送" });
		expect(onResend).not.toHaveBeenCalled();
		const del = screen.queryByRole("menuitem", { name: "删除" });
		if (review === choice) {
			fireEvent.click(screen.getByRole("menuitem", { name: "删除" }));
			expect(remove).toHaveBeenCalledExactlyOnceWith(failedPhoto, choice);
		} else {
			expect(del).toBeNull();
			fireEvent.click(resend);
			expect(onResend).toHaveBeenCalledExactlyOnceWith(failedPhoto);
			onResend.mockClear();
		}
		screen.unmount();
	}
});

test("resend confirms the actual message scope and never names an individual file or position", async () => {
	const send = { retryQueued: vi.fn(async () => true), resolveQueued: vi.fn(async () => true) };
	const close = vi.fn();
	const decision = (request: AttachmentRequest) => (
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<AttachmentDecision request={request} send={send} close={close} onDelivered={undefined} />
		</I18nextProvider>
	);
	for (const [item, title] of [
		[failedPhoto, "重新发送图片？"],
		[{ ...failedPhoto, attachments: [photo, { ...photo, id: "b" }] }, "重新发送 2 张图片？"],
		[{ ...failedPhoto, body: "文字" }, "重新发送消息？"],
	] satisfies [CachedMessage, string][]) {
		const screen = render(decision({ message: item, generation: choice.generation }));
		expect(screen.getByRole("dialog", { name: title })).toBeVisible();
		expect(screen.queryByText(photo.name)).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "取消" }));
		expect(send.retryQueued).not.toHaveBeenCalled();
		screen.unmount();
	}
	const screen = render(decision({ message: failedPhoto, generation: choice.generation }));
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "重发" }));
	});
	expect(send.retryQueued).toHaveBeenCalledExactlyOnceWith("picture", undefined);
	expect(send.resolveQueued).not.toHaveBeenCalled();
	screen.unmount();
	for (const discard of [{ ...choice, following: ["next"] }, choice]) {
		const dialog = render(decision({ message: failedPhoto, generation: choice.generation, discard }));
		expect(dialog.getByRole("dialog", { name: "删除消息？" })).toBeVisible();
		await act(async () => {
			fireEvent.click(dialog.getByRole("button", { name: "删除" }));
		});
		if (discard === choice) expect(send.resolveQueued).toHaveBeenCalledExactlyOnceWith(choice, "discard");
		else expect(send.resolveQueued).not.toHaveBeenCalled();
		dialog.unmount();
	}
});

test("touch holds keep failed attachment actions, then a receipt invalidates the open menu", async () => {
	vi.useFakeTimers();
	try {
		const attachmentActions = { reviewQueued: vi.fn(async () => choice), remove: vi.fn() };
		const screen = render(view([failedPhoto], { attachmentActions }));
		const tile = screen.getByRole("button", { name: /a\.png/ });
		fireEvent.pointerDown(tile, {
			pointerType: "touch",
			pointerId: 1,
			isPrimary: true,
			button: 0,
			clientX: 20,
			clientY: 240,
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(480);
		});
		expect(screen.getByRole("menuitem", { name: "查看图片" })).toBeVisible();
		expect(screen.getByRole("menuitem", { name: "重新发送" })).toBeVisible();
		expect(screen.getByRole("menuitem", { name: "删除" })).toBeVisible();
		screen.rerender(view([{ ...failedPhoto, id: "delivered", sendFailed: false }], { attachmentActions }));
		expect(screen.queryByRole("menu")).toBeNull();
		expect(attachmentActions.remove).not.toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
});

test("appending skips menus on measured rows until keyboard focus restores a real bubble", () => {
	let intersect: (
		entries: { target: Element; isIntersecting: boolean; boundingClientRect: { height: number } }[],
	) => void;
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			constructor(callback: typeof intersect, options?: IntersectionObserverInit) {
				if (options?.root) intersect = callback;
			}
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	const menu = vi.spyOn(messageActions, "messageMenuRows");
	try {
		const i18n = createI18n("zh-CN");
		const show = (items: CachedMessage[]) => (
			<I18nextProvider i18n={i18n}>
				<div data-conversation-scroll="">
					<ConversationMessages {...props} items={items} />
				</div>
			</I18nextProvider>
		);
		const items = Array.from({ length: 80 }, (_, i) => message(`row-${i}`, person.id));
		const ui = render(show(items));
		const rows = [...ui.container.querySelectorAll<HTMLElement>("[data-message-id]")];
		const first = rows[0];
		if (!first) throw new Error("Missing first message");
		act(() =>
			intersect(
				rows.slice(0, -1).map((target) => ({ target, isIntersecting: false, boundingClientRect: { height: 48 } })),
			),
		);
		expect(ui.container.querySelectorAll("[data-message-placeholder]")).toHaveLength(79);
		menu.mockClear();
		ui.rerender(show([...items, message("latest", person.id)]));
		expect(menu.mock.calls.map(([item]) => item.id)).toEqual(["row-79", "latest"]);
		expect(first).toHaveAttribute("tabindex", "0");
		act(() => first.focus());
		const bubble = first.querySelector<HTMLElement>(".message-bubble");
		if (!bubble) throw new Error("Focus did not restore the first bubble");
		expect(bubble).toHaveFocus();
		fireEvent.keyDown(bubble, { key: "ContextMenu" });
		expect(ui.getByRole("menuitem", { name: "复制" })).toBeVisible();
	} finally {
		menu.mockRestore();
		vi.unstubAllGlobals();
	}
});

test("focused shortcuts and touch menus jump to the exact original in this chat only", async () => {
	vi.useFakeTimers();
	try {
		const onShowInChat = vi.fn();
		const items = [
			message("self-original", person.id),
			message("bot-original", bot.id, { senderKind: "bot" }),
			message("view-only", bot.id, { senderKind: "bot", streaming: true }),
			message("other-thread", person.id, { conversationId: "private" }),
			message("temp_pending", person.id),
		];
		const ui = render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<ConversationMessages {...props} items={items} onShowInChat={onShowInChat} />
			</I18nextProvider>,
		);
		const shortcuts = ui.container.querySelectorAll('[data-message-shortcut="viewInChat"]');
		expect(shortcuts).toHaveLength(3);
		for (const button of shortcuts) fireEvent.click(button);
		expect(onShowInChat.mock.calls).toEqual([["self-original"], ["bot-original"], ["view-only"]]);
		fireEvent.pointerDown(ui.getByText("正文 self-original"), {
			pointerType: "touch",
			pointerId: 1,
			isPrimary: true,
			button: 0,
			clientX: 16,
			clientY: 240,
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(480);
		});
		const row = ui.getByRole("menuitem", { name: "在聊天中查看" });
		fireEvent.pointerDown(row, { pointerType: "touch", pointerId: 2, isPrimary: true, button: 0 });
		fireEvent.click(row);
		expect(onShowInChat).toHaveBeenLastCalledWith("self-original");
	} finally {
		vi.useRealTimers();
	}
});

test("quote jumps resolve the visible content instead of the sender row or a nested control", () => {
	const file = { id: "plan", kind: "file" as const, name: "plan.pdf", mimeType: "application/pdf", size: 10 };
	const { container } = render(
		view([
			message("plain", "alice"),
			message("mixed", "alice", { attachments: [photo, file] }),
			message("image", person.id, { body: "", attachments: [photo] }),
			message("file", "alice", { body: "", attachments: [file] }),
			message("task", bot.id, { body: "", senderKind: "bot", taskSession: { id: "t", title: "旅行" } }),
			message("note", person.id, { body: "", meeting: { id: "m", title: "录音" } }),
			message("removed", "bob", { recalled: { at: "2026-11-15T00:00:00Z", by: "sender" } }),
		]),
	);
	for (const [id, selector] of Object.entries({
		plain: ".message-bubble",
		mixed: ".message-bubble",
		image: ".message-attachment-media",
		file: ".message-attachment-file",
		task: "[data-meeting-task-card]",
		note: "[data-meeting-task-card]",
		removed: ".system-notice-text",
	})) {
		const entry = container.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
		if (!entry) throw new Error(id);
		expect(messageJumpTarget(entry)).toBe(entry.querySelector(selector));
	}
});

test("expand only the last eligible quota failure, retaining one continuation per actual prompt", () => {
	const failure = (id: string, prompt: string, status: "failed" | "running" = "failed") =>
		message(id, bot.id, {
			senderKind: "bot",
			body: null,
			run: {
				id: `run-${id}`,
				messageId: id,
				userMessageId: prompt,
				conversationId: conversation.id,
				status,
				failureReason: "main_quota_exhausted",
			},
		});
	const inputs = [message("a", person.id), message("b", person.id), message("peer", "alice")];
	const items = [...inputs, failure("a1", "a"), failure("b1", "b"), failure("a2", "a"), failure("other", "peer")];
	const turns = quotaTurns(items, person.id);
	expect([...turns.cards]).toEqual(["b1", "a2"]);
	expect(turns.expanded).toBe("a2");
	const active = quotaTurns([...items, failure("a3", "a", "running")], person.id);
	expect([...active.cards]).toEqual(["b1"]);
	expect(active.expanded).toBe("b1");
	const older = quotaTurns(items, person.id, "2026-11-15T00:01:00Z");
	expect(older.expanded).toBeUndefined();
	expect([...older.cards]).toEqual(["b1", "a2"]);
	const unsafe = failure("unsafe", "a");
	if (unsafe.run) unsafe.run.canRetry = false;
	expect(quotaTurns([...inputs, unsafe], person.id).cards.size).toBe(0);
});

test("references to my own words use the direct Bot chat's portrait only in that chat", () => {
	const avatarUrl = "/files/chosen.png";
	const members = [
		{ ...person, memberId: person.id },
		{ ...bot, memberId: bot.id, avatarUrl },
	];
	const quote = message("original", person.id);
	const reply = message("reply", bot.id, {
		senderKind: "bot",
		run: {
			id: "run",
			conversationId: conversation.id,
			messageId: "reply",
			userMessageId: quote.id,
			status: "completed",
			activity: [
				{ label: "", memorySources: [{ conversationId: conversation.id, messageId: quote.id, title: "原话" }] },
			],
		},
	});
	const chat = (kind: Conversation["kind"]) =>
		view([quote, reply], { conversation: { ...conversation, kind, members } });
	const screen = render(chat("direct"));
	const trigger = () => screen.getByRole("button", { name: "1 个来源" });
	const portrait = trigger().querySelector("img") as HTMLImageElement;
	expect(portrait).toHaveAttribute("src", avatarUrl);
	expect(screen.container.querySelector("[data-message-sender-avatar]")).toBeNull();
	fireEvent.load(portrait);
	expect(trigger().querySelector("[data-bot-face]")).toBeNull();
	fireEvent.error(portrait);
	expect(trigger().querySelector("[data-bot-eyes]")).toBeVisible();
	screen.rerender(chat("group"));
	expect(trigger().querySelector("img, [data-bot-face]")).toBeNull();
	expect(trigger().querySelector(".lucide-message-circle")).toBeVisible();
});

test("a local quota line stays between same-sender replies and only opens usage in my own Bot chat", () => {
	const direct: Conversation = {
		...conversation,
		kind: "direct",
		members: [person, bot].map(({ id, kind, displayName, avatarUrl, handle }) => ({
			memberId: id,
			kind,
			displayName,
			avatarUrl,
			handle,
		})),
	};
	const open = vi.fn();
	const rows = ["first", "next"].map((id) => message(id, bot.id, { senderKind: "bot" }));
	const mount = (chat: Conversation, locale: "zh-CN" | "en" = "zh-CN") => (
		<I18nextProvider i18n={createI18n(locale)}>
			<ConversationMessages
				{...props}
				items={rows}
				conversation={chat}
				lowQuota={{ messageId: "first", percent: 20 }}
				onOpenQuota={open}
			/>
		</I18nextProvider>
	);
	const { container, getByRole, rerender } = render(mount(direct));
	expect(container.textContent).toContain("正文 first今日额度还剩 20%查看额度正文 next");
	const notice = getByRole("button", { name: "今日额度还剩 20%" });
	expect(notice).toHaveAccessibleDescription("查看额度");
	expect(notice.closest("[data-message-id]")).toBeNull();
	fireEvent.click(notice);
	expect(open).toHaveBeenCalledOnce();
	rerender(mount(direct, "en"));
	expect(getByRole("button", { name: "20% of today’s allowance left" })).toBeVisible();
	rerender(mount(conversation));
	expect(container.textContent).not.toContain("今日额度");
});

test("only adjacent structured quota receipts merge; hand-ins, different causes and human text survive", () => {
	const task = message("t", bot.id, {
		senderKind: "bot",
		type: "task_notice",
		run: null,
		taskNotice: { id: "a", title: "库存检查", status: "failed", quotaReason: "main_quota_exhausted" },
	});
	const schedule = message("s", bot.id, {
		senderKind: "bot",
		scheduleNotice: { id: "s", title: "日报", reason: "background_quota_exhausted" },
	});
	const delivered = message("d", bot.id, {
		senderKind: "bot",
		type: "task_notice",
		taskNotice: { id: "b", title: "报告", status: "completed" },
		body: "今日额度已用完",
	});
	const items = [
		task,
		schedule,
		delivered,
		{ ...task, id: "new" },
		message("reserve", bot.id, {
			senderKind: "bot",
			scheduleNotice: { id: "r", title: "关注", reason: "background_quota_floor" },
		}),
		{ ...schedule, id: "user", senderKind: "person" as const, senderId: person.id },
	];
	const { notices } = quotaTurns(items, person.id);
	expect(notices.get("t")).toBeNull();
	expect(notices.get("s")?.tasks.map((t) => t.title)).toEqual(["库存检查", "日报"]);
	expect(notices.has("d")).toBe(false);
	expect(notices.get("new")?.tasks.map((t) => t.title)).toEqual(["库存检查"]);
	expect(notices.get("reserve")?.reserved).toBe(true);
	expect(notices.has("user")).toBe(false);
});

test("re-rendering an attachment-only local message keeps a single set of cards beside its reaction", () => {
	const privateChat: Conversation = {
		...conversation,
		kind: "direct",
		members: [person, bot].map(({ id, kind, handle, displayName, avatarUrl }) => ({
			memberId: id,
			kind,
			handle,
			displayName,
			avatarUrl,
		})),
	};
	const links = ["photo.jpg", "movie.mp4", "book.pdf", "table.xlsx"]
		.map((name, index) => `[${name}](yonder-file:con_mac/~%2FYonder%2F${String(index).repeat(32)}%2F${name})`)
		.join("\n");
	const chat = (body: string) => view([message("copy", person.id, { body })], { conversation: privateChat });
	const { container, rerender } = render(chat(links));
	for (let i = 0; i < 3; i++) rerender(chat(links));
	expect(container.querySelectorAll(".message-attachment-open")).toHaveLength(4);
	expect(container.querySelector(".message-bubble")).toBeNull();
	rerender(chat(`附上资料\n\n${links}`));
	expect(container.querySelectorAll(".message-attachment-open")).toHaveLength(4);
	expect(container.querySelector(".message-bubble")?.textContent).toBe("附上资料");
	rerender(view([message("copy", person.id, { body: links })]));
	expect(container.querySelector(".message-attachments")).toBeNull();
});
