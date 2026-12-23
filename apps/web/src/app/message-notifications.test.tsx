// @vitest-environment jsdom
import { act, fireEvent, render } from "@testing-library/react";
import type { ServerEvent } from "@yonder/protocol";
import { beforeEach, expect, test, vi } from "vitest";
import { AppNoticeProvider } from "../features/shared/notice.tsx";
import { MessageNotifications, notificationDestination } from "./message-notifications.tsx";

const desktop = vi.hoisted(() => ({
	refresh: vi.fn(),
	foreground: true,
	mac: false,
	listener: undefined as ((event: ServerEvent) => void) | undefined,
	item: vi.fn(),
	show: vi.fn(async () => true),
	dismiss: vi.fn(async () => {}),
	soundEnabled: true,
	open: undefined as ((target: Record<string, string>) => void) | undefined,
}));
vi.mock("@yonder/ui-data", () => ({
	useConversations: () => ({ refetch: desktop.refresh }),
	useData: () => ({
		api: { item: desktop.item },
		storage: { get: () => null, set: () => {}, remove: () => {}, clear: () => {} },
		realtime: {
			subscribeEvents(listener: (event: ServerEvent) => void) {
				desktop.listener = listener;
				return () => {
					desktop.listener = undefined;
				};
			},
		},
	}),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../lib/foreground.ts", () => ({
	isForeground: () => desktop.foreground,
	subscribeForeground: () => () => {},
}));
vi.mock("../lib/keychain.ts", () => ({ isTauri: () => true }));
vi.mock("../lib/platform.ts", () => ({ isMacDesktopShell: () => desktop.mac }));
vi.mock("../lib/native-notifications.ts", () => ({
	isNativeMobileNotifications: () => false,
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
	desktop.item.mockReset();
	desktop.show.mockClear();
	desktop.dismiss.mockClear();
	desktop.soundEnabled = true;
});

test("current chat stays quiet, another chat shows one clickable in-app alert, background uses the system", async () => {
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
	const chat = (id: string) => (
		<AppNoticeProvider scope="mem_owner">
			<MessageNotifications personId="mem_owner" conversationId={id} onOpen={onOpen} />
		</AppNoticeProvider>
	);
	const view = render(chat("cnv_chat"));
	await act(async () => send("current"));
	expect(view.queryByText("Friend")).toBeNull();
	view.rerender(chat("cnv_other"));
	await act(async () => {
		send("foreground");
		send("foreground");
	});
	fireEvent.click(view.getByRole("button", { name: /Friend/ }));
	expect(onOpen).toHaveBeenCalledExactlyOnceWith("cnv_chat");
	expect(view.queryByText("Friend")).toBeNull();
	await act(async () => send("new"));
	expect(view.getByText("Friend")).toBeDefined();
	view.rerender(chat("cnv_chat"));
	expect(view.queryByText("Friend")).toBeNull();
	expect(desktop.show).not.toHaveBeenCalled();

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

test("a notification for a different signed-in member cannot open its conversation", async () => {
	const onOpen = vi.fn();
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={onOpen} />);
	await act(async () => {});
	await act(async () => desktop.open?.({ notificationId: "n", conversationId: "cnv_tap", messageId: "m" }));
	await act(async () =>
		desktop.open?.({ notificationId: "n", conversationId: "cnv_other", messageId: "m", recipientMemberId: "mem_x" }),
	);
	expect(onOpen.mock.calls).toEqual([["cnv_tap"]]);
});

test("a tap with nobody signed in opens nothing", async () => {
	const onOpen = vi.fn();
	render(<MessageNotifications personId={undefined} conversationId={null} onOpen={onOpen} />);
	await act(async () => {});
	expect(desktop.open).toBeDefined();
	await act(async () => desktop.open?.({ notificationId: "n", conversationId: "cnv_tap", messageId: "m" }));
	expect(onOpen).not.toHaveBeenCalled();
});

test("a pin keeps the foreground banner and reading the last message removes it", async () => {
	const view = render(
		<AppNoticeProvider scope="mem_owner">
			<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />
		</AppNoticeProvider>,
	);
	const at = "2026-11-19T00:00:00Z";
	const conversationId = "cnv_read";
	const change = (eventId: string) =>
		desktop.listener?.({ type: "conversation.state_changed", at, eventId, conversationId });
	await act(async () =>
		desktop.listener?.({
			type: "notification.created",
			eventId: "one",
			at,
			notification: {
				kind: "message",
				id: "one",
				conversationId,
				messageId: "msg_one",
				senderName: "Friend",
				senderKind: "person",
				body: "Hello",
			},
		}),
	);
	desktop.refresh.mockResolvedValueOnce({
		isSuccess: true,
		data: { items: [{ id: conversationId, pinned: true, unreadCount: 1 }] },
	});
	await act(async () => change("pin"));
	expect(view.queryByText("Friend")).not.toBeNull();
	await act(async () => change("read"));
	expect(view.queryByText("Friend")).toBeNull();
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
	expect(onOpen).toHaveBeenCalledExactlyOnceWith("cnv_task_chat", "run_task");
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

test("an explicit task icon sits between sender and task names and the foreground preview stays inside the app", async () => {
	const profileFor = vi.fn(() => ({ avatarUrl: "/files/test.png" }));
	const onOpen = vi.fn();
	const view = render(
		<AppNoticeProvider scope="mem_owner">
			<MessageNotifications personId="mem_owner" conversationId={null} onOpen={onOpen} profileFor={profileFor} />
		</AppNoticeProvider>,
	);
	const send = (id: string) =>
		desktop.listener?.({
			type: "notification.created",
			eventId: id,
			at: "2026-12-14T01:00:00Z",
			notification: {
				id,
				kind: "bot_reply",
				conversationId: "cnv_1",
				itemId: "task_1",
				messageId: "m",
				preview: "hidden",
				senderKind: "system",
				senderName: "Yonder",
				body: "New message",
				foregroundPreview: {
					senderId: "bot_1",
					senderKind: "bot",
					senderName: "Lin",
					taskTitle: "Trip",
					taskIconId: "travel",
					body: "Private itinerary",
				},
			},
		});
	await act(async () => send("foreground"));
	expect(view.container.querySelector('.notification-portrait img[src="/files/test.png"]')).toBeTruthy();
	expect(view.container.querySelectorAll(".notification-portrait img")).toHaveLength(2);
	expect(view.container.querySelector(".notification-badge")).toBeTruthy();
	const icon = view.container.querySelector('strong > [data-task-icon="travel"]');
	expect(icon).toBeTruthy();
	expect(icon?.parentElement?.textContent).toMatch(/^Lin\s+Trip$/);
	fireEvent.click(view.getByRole("button", { name: /Lin.*Trip.*Private itinerary/ }));
	expect(onOpen).toHaveBeenCalledExactlyOnceWith("cnv_1", "task_1");
	desktop.foreground = false;
	await act(async () => send("background"));
	expect(profileFor).toHaveBeenCalledTimes(1);
	expect(desktop.show).toHaveBeenCalledExactlyOnceWith({
		notificationId: "background",
		conversationId: "cnv_1",
		messageId: "m",
		recipientMemberId: "mem_owner",
		itemId: "task_1",
		title: "Yonder",
		body: "New message",
		sound: true,
	});
});

test("an explicit hidden preview never resolves a cached photo or renders a task identity", async () => {
	const profileFor = vi.fn();
	const view = render(
		<AppNoticeProvider scope="mem_owner">
			<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} profileFor={profileFor} />
		</AppNoticeProvider>,
	);
	await act(async () =>
		desktop.listener?.({
			type: "notification.created",
			eventId: "n",
			at: "2026-12-14T01:00:00Z",
			notification: {
				id: "n",
				kind: "bot_reply",
				preview: "hidden",
				senderId: "private",
				senderName: "Private sender",
				senderKind: "bot",
				senderAvatarUrl: "/private.png",
				body: "Private reply",
				conversationTitle: "Private group",
				taskIconId: "travel",
				taskTitle: "Private trip",
				itemId: "t",
				conversationId: "c",
			},
		}),
	);
	expect(profileFor).not.toHaveBeenCalled();
	expect(view.container.textContent).not.toContain("Private");
	expect(view.container.querySelector('[data-task-icon],img[src="/private.png"]')).toBeNull();
	expect(view.getByText("Yonder")).toBeDefined();
	expect(view.container.querySelectorAll("img")).toHaveLength(1);
	expect(view.container.querySelector(".notification-badge")).toBeNull();
});

test("Mac communication identity is only sent for explicit full Bot messages", async () => {
	desktop.foreground = false;
	desktop.mac = true;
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
	for (let i = 3; i <= 6; i++)
		expect(desktop.show).not.toHaveBeenNthCalledWith(i, expect.objectContaining({ bot: expect.anything() }));
});

test("replayed Mac task alerts resolve a missing portrait once and never consult the profile for hidden previews", async () => {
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
	expect(profileFor).toHaveBeenCalledExactlyOnceWith("bot", "c");
	expect(desktop.show).toHaveBeenCalledTimes(2);
	expect(desktop.show).toHaveBeenNthCalledWith(
		1,
		expect.objectContaining({ title: "Lin · ✈️ Trip", bot: { senderId: "bot", avatarUrl: "/media/bot-avatar.png" } }),
	);
	expect(desktop.show).toHaveBeenNthCalledWith(2, {
		title: "Yonder",
		body: "messages.newMessage",
		sound: true,
		notificationId: "hidden",
		conversationId: "c",
		messageId: "hidden",
		recipientMemberId: "mem_owner",
		itemId: "task",
	});
});
