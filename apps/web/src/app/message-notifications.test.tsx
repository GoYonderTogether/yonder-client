// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import type { ServerEvent } from "@yonder/protocol";
import { beforeEach, expect, test, vi } from "vitest";
import { MessageNotifications, notificationDestination } from "./message-notifications.tsx";

const desktop = vi.hoisted(() => ({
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
vi.mock("../lib/foreground.ts", () => ({ isForeground: () => desktop.foreground }));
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
	desktop.foreground = true;
	desktop.mac = false;
	desktop.item.mockReset();
	desktop.show.mockClear();
	desktop.soundEnabled = true;
});

test("foreground never presents an alert and the background presents each new notification once", async () => {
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
	const view = render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	await act(async () => send("foreground"));
	expect(view.container.childElementCount).toBe(0);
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

test("a tapped system notification opens its conversation whatever recipient the payload names", async () => {
	const onOpen = vi.fn();
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={onOpen} />);
	await act(async () => {});
	await act(async () => desktop.open?.({ notificationId: "n", conversationId: "cnv_tap", messageId: "m" }));
	await act(async () =>
		desktop.open?.({ notificationId: "n", conversationId: "cnv_other", messageId: "m", recipientMemberId: "mem_x" }),
	);
	expect(onOpen.mock.calls).toEqual([["cnv_tap"], ["cnv_other"]]);
});

test("a tap with nobody signed in opens nothing", async () => {
	const onOpen = vi.fn();
	render(<MessageNotifications personId={undefined} conversationId={null} onOpen={onOpen} />);
	await act(async () => {});
	expect(desktop.open).toBeDefined();
	await act(async () => desktop.open?.({ notificationId: "n", conversationId: "cnv_tap", messageId: "m" }));
	expect(onOpen).not.toHaveBeenCalled();
});

test("a read conversation has its desktop notification taken down", async () => {
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	await act(async () =>
		desktop.listener?.({
			type: "conversation.state_changed",
			at: "2026-11-19T00:00:00Z",
			eventId: "state",
			conversationId: "cnv_read",
		}),
	);
	expect(desktop.dismiss).toHaveBeenCalledWith("cnv_read");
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

test("macOS alerts for live settled tasks once and taps go to the corresponding Task page", async () => {
	desktop.mac = true;
	desktop.foreground = false;
	const at = "2026-12-01T00:00:00Z";
	desktop.item.mockResolvedValue({
		source: "conversation",
		id: "cnv_task",
		conversationId: "cnv_task",
		state: "completed",
		endedAt: at,
		title: "Private briefing",
		result: "Private output",
	});
	const onOpen = vi.fn((conversationId: string, itemId?: string) =>
		notificationDestination(conversationId, itemId, "cnv_main"),
	);
	render(
		<MessageNotifications
			personId="mem_owner"
			conversationId={null}
			isChatConversation={(id) => id === "cnv_main"}
			onOpen={onOpen}
		/>,
	);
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
	expect(desktop.item).toHaveBeenCalledExactlyOnceWith("cnv_task");
	expect(desktop.show).toHaveBeenCalledTimes(2);
	for (const [itemId, conversationId, body] of [
		["cnv_task", "cnv_task", "messages.itemCompleted"],
		["run_subtask", "cnv_main", "messages.itemWaiting"],
	] as const) {
		expect(desktop.show).toHaveBeenCalledWith(
			expect.objectContaining({ itemId, conversationId, body, title: "nav.tasks" }),
		);
		await act(async () => desktop.open?.({ notificationId: "n", conversationId, itemId, messageId: "" }));
	}
	expect(onOpen.mock.results.map(({ value }) => value)).toEqual(["/tasks/cnv_task", "/tasks/run_subtask"]);
	desktop.foreground = true;
	const finishedSubtask = {
		...subtask,
		eventId: "foreground-subtask",
		subtask: { ...subtask.subtask, status: "completed" },
	} as const;
	await act(async () => desktop.listener?.(finishedSubtask));
	desktop.foreground = false;
	await act(async () => desktop.listener?.({ ...finishedSubtask, eventId: "repeated-foreground-subtask" }));
	expect(desktop.show).toHaveBeenCalledTimes(2);
});
