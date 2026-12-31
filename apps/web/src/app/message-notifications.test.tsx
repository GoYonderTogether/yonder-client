// @vitest-environment jsdom
import { act, render, renderHook } from "@testing-library/react";
import type { Conversation, Message, ServerEvent } from "@yonder/protocol";
import { beforeEach, expect, test, vi } from "vitest";
import { MessageNotifications, notificationDestination, useIncomingMessageHaptic } from "./message-notifications.tsx";

const desktop = vi.hoisted(() => ({
	refresh: vi.fn(),
	foreground: true,
	mac: false,
	phone: false,
	haptic: vi.fn(),
	listener: undefined as ((event: ServerEvent) => void) | undefined,
	item: vi.fn(),
	show: vi.fn(async () => true),
	dismiss: vi.fn(async () => {}),
	soundEnabled: true,
	open: undefined as ((target: Record<string, string>) => void) | undefined,
}));
const realtime = {
	subscribeEvents(listener: (event: ServerEvent) => void) {
		desktop.listener = listener;
		return () => {
			desktop.listener = undefined;
		};
	},
};
vi.mock("@yonder/ui-data", () => ({
	useConversations: () => ({ refetch: desktop.refresh }),
	useData: () => ({
		api: { item: desktop.item },
		storage: { get: () => null, set: () => {}, remove: () => {}, clear: () => {} },
		realtime,
	}),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../lib/foreground.ts", () => ({
	isForeground: () => desktop.foreground,
	subscribeForeground: () => () => {},
}));
vi.mock("../lib/keychain.ts", () => ({ isTauri: () => true }));
vi.mock("../lib/haptics.ts", () => ({ haptic: desktop.haptic }));
vi.mock("../lib/platform.ts", () => ({ isMacDesktopShell: () => desktop.mac }));
vi.mock("../lib/native-notifications.ts", () => ({
	isNativeMobileNotifications: () => desktop.phone,
	listenNativeNotificationOpen: async (callback: (target: Record<string, string>) => void) => {
		desktop.open = callback;
		return () => {};
	},
	showDesktopNotification: desktop.show,
	dismissDesktopNotification: desktop.dismiss,
}));
vi.mock("../lib/message-sound.ts", () => ({ messageSoundEnabled: () => desktop.soundEnabled }));
vi.mock("../lib/web-push.ts", () => ({
	hasWebPushSubscription: async () => false,
	listenWebPushOpen: () => () => {},
}));

beforeEach(() => {
	desktop.refresh
		.mockReset()
		.mockResolvedValue({ isSuccess: true, data: { items: [{ id: "cnv_read", unreadCount: 0 }] } });
	desktop.foreground = true;
	desktop.mac = false;
	desktop.phone = false;
	desktop.haptic.mockClear();
	desktop.item.mockReset();
	desktop.show.mockClear();
	desktop.dismiss.mockClear();
	desktop.soundEnabled = true;
});

const chat: Conversation = {
	id: "chat",
	kind: "direct",
	title: null,
	members: [],
	lastMessageAt: null,
	unreadCount: 0,
	pinned: false,
	version: 1,
};
const incoming = (id: string, changes: Partial<Message> = {}): Message => ({
	id,
	conversationId: chat.id,
	senderId: "friend",
	senderKind: "person",
	type: "text",
	body: "Hi",
	attachments: [],
	replyToId: null,
	createdAt: "2026-12-31T00:00:00Z",
	editedAt: null,
	streaming: false,
	version: 1,
	...changes,
});
function chatView() {
	let items: Message[] = [];
	const state = { conversation: chat as Conversation | undefined, covered: false };
	const canRead = () => !state.covered && desktop.foreground;
	const { rerender } = renderHook(() => useIncomingMessageHaptic("me", state.conversation, items, canRead));
	const emit = (message: Message, type: "message.created" | "message.updated" = "message.created") =>
		desktop.listener?.({ type, at: message.createdAt, eventId: message.id, message });
	const commit = (message: Message) => {
		items = [...items.filter((old) => old.id !== message.id), message];
		rerender();
	};
	return { state, emit, commit, rerender };
}

test("a visible phone chat gives one light tap per burst of new messages, never for history or a duplicate", () => {
	desktop.phone = true;
	const { emit, commit } = chatView();
	const now = vi.spyOn(performance, "now").mockReturnValue(1000);
	try {
		const first = incoming("first", {
			body: null,
			attachments: [{ id: "img", name: "image", kind: "image", size: 1, mimeType: "image/png" }],
		});
		emit(first);
		expect(desktop.haptic).not.toHaveBeenCalled();
		commit(first);
		expect(desktop.haptic).toHaveBeenCalledExactlyOnceWith("light");
		emit(incoming("burst"));
		commit(incoming("burst"));
		now.mockReturnValue(3000);
		commit(incoming("older"));
		emit(first);
		commit(first);
		emit(incoming("edited"), "message.updated");
		commit(incoming("edited"));
		desktop.listener?.({
			type: "notification.created",
			at: first.createdAt,
			eventId: "notice",
			notification: {
				id: "notice",
				kind: "message",
				conversationId: chat.id,
				messageId: first.id,
				senderName: "Friend",
				senderKind: "person",
				body: "Image",
			},
		});
		expect(desktop.haptic).toHaveBeenCalledTimes(1);
		emit(incoming("later"));
		commit(incoming("later"));
		expect(desktop.haptic).toHaveBeenCalledTimes(2);
	} finally {
		now.mockRestore();
	}
});

test.each(["live", "restored", "batched"])("a %s Bot stream taps only when its reply finishes", (mode) => {
	desktop.phone = true;
	const { emit, commit } = chatView();
	const initial = incoming("bot-reply", { senderKind: "bot", senderId: "bot", streaming: true, body: null });
	const part = { ...initial, body: "Hel" };
	if (mode !== "restored") emit(initial);
	if (mode !== "batched") commit(initial);
	if (mode === "live") {
		emit(part, "message.updated");
		commit(part);
	}
	expect(desktop.haptic).not.toHaveBeenCalled();
	const final = { ...part, body: "Hello", streaming: false, readableAt: "2026-12-31T00:00:07Z" };
	emit(final, "message.updated");
	commit(final);
	expect(desktop.haptic).toHaveBeenCalledExactlyOnceWith("light");
});

test("only incoming chat content in the unmuted, uncovered foreground can tap", () => {
	desktop.phone = true;
	const { state, emit, commit, rerender } = chatView();
	const send = (message: Message) => {
		emit(message);
		commit(message);
	};
	send(incoming("own", { senderId: "me" }));
	send(incoming("other", { conversationId: "other" }));
	send(incoming("system", { type: "system" }));
	send(incoming("task", { senderKind: "bot", type: "task_notice" }));
	send(incoming("schedule", { senderKind: "bot", scheduleNotice: { id: "s", title: "Meeting", reason: "paused" } }));
	send(incoming("empty", { senderKind: "bot", body: "" }));
	const run = { id: "r", conversationId: chat.id, userMessageId: "own", messageId: "bot", status: "failed" } as const;
	desktop.listener?.({ type: "run.updated", eventId: "r", at: "2026-12-31T00:00:01Z", run });
	send(incoming("bot", { senderKind: "bot", run }));
	desktop.foreground = false;
	emit(incoming("background"));
	desktop.foreground = true;
	commit(incoming("background"));
	state.covered = true;
	send(incoming("covered"));
	state.covered = false;
	state.conversation = { ...chat, muted: true };
	rerender();
	send(incoming("muted"));
	state.conversation = {
		...chat,
		visit: { id: "visit", botId: "bot", role: "host", state: "open", trialSent: 0, trialLimit: 1 },
	};
	rerender();
	send(incoming("watched"));
	state.conversation = undefined;
	rerender();
	send(incoming("inactive"));
	state.conversation = chat;
	rerender();
	expect(desktop.haptic).not.toHaveBeenCalled();
	send(incoming("proactive", { senderId: "bot", senderKind: "bot" }));
	expect(desktop.haptic).toHaveBeenCalledExactlyOnceWith("light");
});

test("a desktop chat never taps on a realtime message", () => {
	const { emit, commit } = chatView();
	emit(incoming("desktop"));
	commit(incoming("desktop"));
	expect(desktop.haptic).not.toHaveBeenCalled();
});

test("current chat stays quiet, another chat uses a silent system alert, background plays sound", async () => {
	const send = (id: string) =>
		desktop.listener?.({
			type: "notification.created",
			at: "2026-11-19T00:00:00Z",
			eventId: id,
			notification: {
				id,
				kind: "message",
				conversationId: "cnv_chat",
				messageId: "msg_chat",
				senderName: "Friend",
				senderKind: "person",
				body: "See you at nine.",
			},
		});
	const onOpen = vi.fn();
	const chat = (id: string) => <MessageNotifications personId="mem_owner" conversationId={id} onOpen={onOpen} />;
	const view = render(chat("cnv_chat"));
	await act(async () => send("current"));
	expect(view.container.innerHTML).toBe("");
	expect(desktop.show).not.toHaveBeenCalled();

	view.rerender(chat("cnv_other"));
	await act(async () => {
		send("foreground");
		send("foreground");
	});
	expect(view.container.innerHTML).toBe("");
	expect(desktop.show).toHaveBeenCalledExactlyOnceWith({
		notificationId: "foreground",
		conversationId: "cnv_chat",
		messageId: "msg_chat",
		recipientMemberId: "mem_owner",
		title: "Friend",
		body: "See you at nine.",
		sound: false,
	});

	desktop.show.mockClear();
	desktop.foreground = false;
	await act(async () => {
		send("foreground");
		send("background");
		send("background");
	});
	expect(desktop.show).toHaveBeenCalledExactlyOnceWith({
		notificationId: "background",
		conversationId: "cnv_chat",
		messageId: "msg_chat",
		recipientMemberId: "mem_owner",
		title: "Friend",
		body: "See you at nine.",
		sound: true,
	});
});

test("native mobile shells skip local desktop notifications in both foreground and background", async () => {
	desktop.phone = true;
	render(<MessageNotifications personId="mem_owner" conversationId="cnv_other" onOpen={vi.fn()} />);
	const send = (id: string) =>
		desktop.listener?.({
			type: "notification.created",
			at: "2026-11-19T00:00:00Z",
			eventId: id,
			notification: {
				id,
				kind: "message",
				conversationId: "cnv_chat",
				messageId: "msg_chat",
				senderName: "Friend",
				senderKind: "person",
				body: "Hello mobile.",
			},
		});
	await act(async () => send("fg"));
	desktop.foreground = false;
	await act(async () => send("bg"));
	expect(desktop.show).not.toHaveBeenCalled();
});

test("a notification for a different signed-in member cannot open its conversation", async () => {
	const onOpen = vi.fn();
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={onOpen} />);
	await act(async () => {});
	await act(async () => desktop.open?.({ notificationId: "n", conversationId: "cnv_tap", messageId: "m" }));
	await act(async () =>
		desktop.open?.({ notificationId: "n", conversationId: "cnv_other", messageId: "m", recipientMemberId: "mem_x" }),
	);
	expect(onOpen.mock.calls).toEqual([["cnv_tap", undefined, "m"]]);
});

test("a tap with nobody signed in opens nothing", async () => {
	const onOpen = vi.fn();
	render(<MessageNotifications personId={undefined} conversationId={null} onOpen={onOpen} />);
	await act(async () => {});
	expect(desktop.open).toBeDefined();
	await act(async () => desktop.open?.({ notificationId: "n", conversationId: "cnv_tap", messageId: "m" }));
	expect(onOpen).not.toHaveBeenCalled();
});

test("only a confirmed zero unread count withdraws the desktop conversation", async () => {
	const changed = () =>
		desktop.listener?.({
			type: "conversation.state_changed",
			at: "2026-11-19T00:00:00Z",
			eventId: "state",
			conversationId: "cnv_read",
		});
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	desktop.refresh
		.mockResolvedValueOnce({ isSuccess: true, data: { items: [{ id: "cnv_read", unreadCount: 1 }] } })
		.mockResolvedValueOnce({ isSuccess: true, data: { items: [] } })
		.mockResolvedValueOnce({ isSuccess: false, data: { items: [{ id: "cnv_read", unreadCount: 0 }] } });
	for (let i = 0; i < 3; i++) await act(async () => changed());
	expect(desktop.dismiss).not.toHaveBeenCalled();
	await act(async () => changed());
	expect(desktop.dismiss).toHaveBeenCalledExactlyOnceWith("cnv_read");
});

test("a previous account's read result cannot dismiss the new account's conversation", async () => {
	const chat = (personId: string) => (
		<MessageNotifications personId={personId} conversationId={null} onOpen={vi.fn()} />
	);
	let resolveRead: (value: unknown) => void;
	desktop.refresh.mockReturnValueOnce(
		new Promise((resolve) => {
			resolveRead = resolve;
		}),
	);
	const view = render(chat("A"));
	await act(async () => {
		desktop.listener?.({
			type: "conversation.state_changed",
			at: "2026-11-19T00:00:00Z",
			eventId: "read",
			conversationId: "cnv_read",
		});
	});
	view.rerender(chat("B"));
	await act(async () => resolveRead({ isSuccess: true, data: { items: [{ id: "cnv_read", unreadCount: 0 }] } }));
	expect(desktop.dismiss).not.toHaveBeenCalled();
});

test("a completed Task chat reply uses the normal notification and opens the item's route", async () => {
	desktop.mac = true;
	desktop.foreground = false;
	const onOpen = vi.fn();
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={onOpen} />);
	const at = "2026-12-01T00:00:00Z";
	await act(async () => {
		desktop.listener?.({
			type: "run.updated",
			at,
			eventId: "run",
			run: {
				id: "run_task",
				conversationId: "cnv_task_chat",
				messageId: "msg_out",
				userMessageId: "msg_in",
				status: "completed",
			},
		});
		desktop.listener?.({
			type: "notification.created",
			at,
			eventId: "notification",
			notification: {
				id: "notification",
				kind: "bot_reply",
				conversationId: "cnv_task_chat",
				itemId: "run_task",
				messageId: "msg_out",
				senderName: "Bot",
				senderKind: "bot",
				body: "Task reply",
			},
		});
	});
	expect(desktop.item).not.toHaveBeenCalled();
	expect(desktop.show).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ itemId: "run_task", conversationId: "cnv_task_chat", sound: true }),
	);
	await act(async () =>
		desktop.open?.({
			notificationId: "notification",
			conversationId: "cnv_task_chat",
			itemId: "run_task",
			messageId: "msg_out",
		}),
	);
	expect(onOpen).toHaveBeenCalledExactlyOnceWith("cnv_task_chat", "run_task", "msg_out");
});

test("internal work state changes never duplicate a user-facing message", async () => {
	desktop.mac = true;
	desktop.foreground = false;
	const at = "2026-12-01T00:00:00Z";
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	const run: Extract<ServerEvent, { type: "run.updated" }> = {
		type: "run.updated",
		at,
		eventId: "actual-run",
		run: {
			id: "run_task",
			conversationId: "cnv_task",
			messageId: "",
			userMessageId: "msg_in",
			status: "completed",
		},
	};
	const subtask: Extract<ServerEvent, { type: "subtask.updated" }> = {
		type: "subtask.updated",
		at,
		eventId: "actual-subtask",
		subtask: {
			id: "run_subtask",
			conversationId: "cnv_main",
			parentRunId: "run_parent",
			title: "Private subtask",
			status: "waiting_user",
			createdAt: at,
		},
	};
	await act(async () => {
		desktop.listener?.({ ...run, run: { ...run.run, status: "running" } });
		desktop.listener?.({ ...run, run: { ...run.run, conversationId: "cnv_main" } });
		desktop.listener?.(run);
		desktop.listener?.(run);
		desktop.listener?.(subtask);
		desktop.listener?.({ ...subtask, eventId: "repeat-subtask" });
	});
	expect(desktop.item).not.toHaveBeenCalled();
	expect(desktop.show).not.toHaveBeenCalled();
	expect(notificationDestination("cnv_main", "run_subtask", "cnv_main")).toBe("/tasks/run_subtask");
});

test("hidden preview keeps sender identity and avatar without revealing the task title or message body", async () => {
	const profileFor = vi.fn(() => ({ avatarUrl: "/files/test.png" }));
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} profileFor={profileFor} />);
	await act(async () =>
		desktop.listener?.({
			type: "notification.created",
			eventId: "n",
			at: "2026-12-14T01:00:00Z",
			notification: {
				id: "n",
				kind: "bot_reply",
				preview: "hidden",
				senderId: "bot_1",
				senderName: "Lin",
				senderKind: "bot",
				body: "Private reply",
				conversationTitle: "Private group",
				taskIconId: "travel",
				taskTitle: "Trip",
				taskSymbol: "✈️",
				itemId: "t",
				conversationId: "c",
			},
		}),
	);
	expect(profileFor).toHaveBeenCalledExactlyOnceWith("bot_1", "c");
	expect(desktop.show).toHaveBeenCalledExactlyOnceWith({
		notificationId: "n",
		conversationId: "c",
		messageId: "",
		recipientMemberId: "mem_owner",
		itemId: "t",
		title: "Lin",
		body: "messages.newMessage",
		sound: false,
		bot: { senderId: "bot_1", avatarUrl: "/files/test.png" },
	});
});

test("desktop Bot identity is sent on Mac and Windows for both full and hidden Bot messages", async () => {
	desktop.foreground = false;
	desktop.mac = false;
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	const base = {
		kind: "bot_reply" as const,
		conversationId: "cnv_task",
		messageId: "msg_out",
		senderId: "bot-1",
		senderKind: "bot" as const,
		senderName: "小卓",
		preview: "full" as const,
		body: "调研报告已生成，查看详情。",
		taskTitle: "调研报告",
		taskIconId: "research" as const,
		taskSymbol: "🔎",
		itemId: "task",
	};
	const url = "https://yonderbot.net/files/avatars/acc_test/1234567890abcdef.png";
	for (const row of [
		{ id: "default" },
		{ id: "custom", senderAvatarUrl: url },
		{ id: "hidden", preview: "hidden" as const },
		{ id: "notification-test" },
		{ id: "system", senderKind: "system" as const },
		{ id: "person", senderKind: "person" as const },
	]) {
		await act(async () =>
			desktop.listener?.({
				type: "notification.created",
				eventId: row.id,
				at: "2026-12-16T00:00:00Z",
				notification: { ...base, ...row },
			}),
		);
	}
	expect(desktop.show).toHaveBeenCalledTimes(6);
	expect(desktop.show).toHaveBeenNthCalledWith(
		1,
		expect.objectContaining({ title: "小卓 · 🔎 调研报告", bot: { senderId: "bot-1" } }),
	);
	expect(desktop.show).toHaveBeenNthCalledWith(
		2,
		expect.objectContaining({ bot: { senderId: "bot-1", avatarUrl: url } }),
	);
	expect(desktop.show).toHaveBeenNthCalledWith(
		3,
		expect.objectContaining({
			title: "小卓",
			body: "messages.newMessage",
			bot: { senderId: "bot-1" },
		}),
	);
	for (let i = 4; i <= 6; i++)
		expect(desktop.show).not.toHaveBeenNthCalledWith(i, expect.objectContaining({ bot: expect.anything() }));
});

test("replayed desktop task alerts resolve a missing portrait for full and hidden previews", async () => {
	desktop.foreground = false;
	desktop.mac = true;
	const profileFor = vi.fn(() => ({ avatarUrl: "/media/bot-avatar.png" }));
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} profileFor={profileFor} />);
	for (const [eventId, preview] of [
		["one", "full"],
		["replay", "full"],
		["private", "hidden"],
	] as const) {
		await act(async () =>
			desktop.listener?.({
				type: "notification.created",
				eventId,
				at: "2026-12-16T00:00:00Z",
				notification: {
					id: preview,
					kind: "bot_reply",
					conversationId: "c",
					messageId: preview,
					senderId: "bot",
					senderKind: "bot",
					senderName: "Lin",
					preview,
					body: "Ready",
					taskTitle: "Trip",
					taskIconId: "travel",
					taskSymbol: "✈️",
					itemId: "task",
				},
			}),
		);
	}
	expect(profileFor).toHaveBeenCalledTimes(2);
	expect(desktop.show).toHaveBeenCalledTimes(2);
	expect(desktop.show).toHaveBeenNthCalledWith(
		1,
		expect.objectContaining({ title: "Lin · ✈️ Trip", bot: { senderId: "bot", avatarUrl: "/media/bot-avatar.png" } }),
	);
	expect(desktop.show).toHaveBeenNthCalledWith(2, {
		title: "Lin",
		body: "messages.newMessage",
		sound: true,
		notificationId: "hidden",
		conversationId: "c",
		messageId: "hidden",
		recipientMemberId: "mem_owner",
		itemId: "task",
		bot: { senderId: "bot", avatarUrl: "/media/bot-avatar.png" },
	});
});
