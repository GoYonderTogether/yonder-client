// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import type { ServerEvent } from "@yonder/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MessageNotifications } from "./message-notifications.tsx";

const page = vi.hoisted(() => ({
	refresh: vi.fn(),
	foreground: false,
	subscribed: false,
	enabled: true,
	listener: undefined as ((event: ServerEvent) => void) | undefined,
	pushOpen: undefined as ((id: string) => void) | undefined,
	soundEnabled: true,
}));
vi.mock("@yonder/ui-data", () => ({
	useConversations: () => ({ refetch: page.refresh }),
	useData: () => ({
		storage: { get: () => null, set: () => {}, remove: () => {}, clear: () => {} },
		realtime: {
			subscribeEvents(listener: (event: ServerEvent) => void) {
				page.listener = listener;
				return () => {
					page.listener = undefined;
				};
			},
		},
	}),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../lib/foreground.ts", () => ({
	isForeground: () => page.foreground,
	subscribeForeground: () => () => {},
}));
vi.mock("../lib/keychain.ts", () => ({ isTauri: () => false }));
vi.mock("../lib/native-notifications.ts", () => ({
	isNativeMobileNotifications: () => false,
	listenNativeNotificationOpen: async () => () => {},
	showDesktopNotification: vi.fn(),
	dismissDesktopNotification: vi.fn(async () => {}),
}));
vi.mock("../lib/message-sound.ts", () => ({ messageSoundEnabled: () => page.soundEnabled }));
vi.mock("../lib/web-push.ts", () => ({
	hasWebPushSubscription: async () => page.subscribed,
	webPushEnabled: () => page.enabled,
	listenWebPushOpen: (callback: (id: string) => void) => {
		page.pushOpen = callback;
		return () => {};
	},
}));

const shown: { title: string; options?: NotificationOptions | undefined; close: () => void }[] = [];

beforeEach(() => {
	page.refresh
		.mockReset()
		.mockResolvedValue({ isSuccess: true, data: { items: [{ id: "cnv_read", unreadCount: 0 }] } });
	shown.length = 0;
	page.foreground = false;
	page.subscribed = false;
	page.enabled = true;
	page.soundEnabled = true;
	class FakeNotification {
		static permission = "granted";
		onclose: (() => void) | null = null;
		onclick: (() => void) | null = null;
		constructor(
			public title: string,
			public options?: NotificationOptions | undefined,
		) {
			shown.push(this);
		}
		close = vi.fn();
	}
	vi.stubGlobal("Notification", FakeNotification);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

const send = (id: string, conversationId = "cnv_chat") =>
	page.listener?.({
		type: "notification.created",
		at: "2026-11-29T00:00:00Z",
		eventId: id,
		notification: {
			id,
			kind: "message",
			conversationId,
			messageId: `msg_${id}`,
			senderName: "Friend",
			senderKind: "person",
			body: "See you at nine.",
		},
	});

test("a background tab without a Web Push subscription requests an audible system notification", async () => {
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	await act(async () => send("one"));
	expect(shown).toHaveLength(1);
	expect(shown[0]?.title).toBe("Friend");
	expect(shown[0]?.options?.silent).toBe(false);
});

test("turning sound off requests a silent system notification", async () => {
	page.soundEnabled = false;
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	await act(async () => send("silent"));
	expect(shown).toHaveLength(1);
	expect(shown[0]?.options?.silent).toBe(true);
});

test("a browser requiring the service worker requests sound with the same notification", async () => {
	class WorkerOnlyNotification {
		static permission = "granted";
		constructor() {
			throw new TypeError("This browser requires a service worker");
		}
	}
	const showNotification = vi.fn(async () => {});
	vi.stubGlobal("Notification", WorkerOnlyNotification);
	vi.stubGlobal("navigator", { serviceWorker: { getRegistration: async () => ({ showNotification }) } });
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	await act(async () => send("worker"));
	expect(showNotification).toHaveBeenCalledExactlyOnceWith(
		"Friend",
		expect.objectContaining({
			silent: false,
			data: { conversationId: "cnv_chat", socketRecipient: "mem_owner", messageId: "msg_worker" },
		}),
	);
});

test("a tab whose browser holds a Web Push subscription leaves the notification to the service worker", async () => {
	page.subscribed = true;
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	await act(async () => send("two"));
	expect(shown).toHaveLength(0);
});

test("a focused tab keeps the current conversation quiet and shows a silent system alert for another", async () => {
	page.foreground = true;
	render(<MessageNotifications personId="mem_owner" conversationId="cnv_chat" onOpen={vi.fn()} />);
	await act(async () => send("same", "cnv_chat"));
	expect(shown).toHaveLength(0);
	await act(async () => send("other", "cnv_other"));
	expect(shown).toHaveLength(1);
	expect(shown[0]?.title).toBe("Friend");
	expect(shown[0]?.options?.silent).toBe(true);
	expect(shown[0]?.options?.tag).toBe("other");
});

test("hidden Bot notification keeps Bot name and default Bot portrait while hiding body", async () => {
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	await act(async () =>
		page.listener?.({
			type: "notification.created",
			at: "2026-12-16T01:00:00Z",
			eventId: "hidden-bot",
			notification: {
				id: "hidden-bot",
				kind: "bot_reply",
				conversationId: "cnv_bot",
				senderKind: "bot",
				senderName: "Lin",
				preview: "hidden",
				body: "Secret answer",
			},
		}),
	);
	expect(shown).toHaveLength(1);
	expect(shown[0]?.title).toBe("Lin");
	expect(shown[0]?.options?.body).toBe("messages.newMessage");
	expect(shown[0]?.options?.icon).toBeTruthy();
	expect(shown[0]?.options?.icon).not.toBe("/icon-192.png");
	expect(shown[0]?.options?.badge).toBe("/icon-192.png");
});

test("clicking the browser notification and tapping a Web Push one both open the conversation", async () => {
	const onOpen = vi.fn();
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={onOpen} />);
	await act(async () => send("four", "cnv_click"));
	window.focus = vi.fn();
	(shown[0] as unknown as { onclick: () => void }).onclick();
	page.pushOpen?.("cnv_push");
	expect(onOpen.mock.calls).toEqual([
		["cnv_click", undefined, "msg_four"],
		["cnv_push", undefined, undefined],
	]);
});

const changed = (conversationId = "cnv_read") =>
	page.listener?.({
		type: "conversation.state_changed",
		at: "2026-11-29T00:00:00Z",
		eventId: "state",
		conversationId,
	});

test("pinning and partial reads keep the unread alert until the conversation is fully read", async () => {
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	await act(async () => send("first", "cnv_read"));
	const first = shown[0]?.close;
	const partial = { isSuccess: true, data: { items: [{ id: "cnv_read", unreadCount: 1, pinned: true }] } };
	page.refresh.mockResolvedValueOnce(partial).mockResolvedValueOnce(partial);
	await act(async () => changed());
	expect(first).not.toHaveBeenCalled();
	await act(async () => send("second", "cnv_read"));
	const second = shown[1]?.close;
	await act(async () => changed());
	expect(second).not.toHaveBeenCalled();
	await act(async () => changed());
	expect(second).toHaveBeenCalledTimes(1);
	expect(first).toHaveBeenCalledTimes(1);
});

test("an older refresh cannot withdraw a newer alert", async () => {
	let resolveRead: (value: unknown) => void;
	page.refresh.mockReturnValueOnce(
		new Promise((resolve) => {
			resolveRead = resolve;
		}),
	);
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	await act(async () => changed());
	await act(async () => send("later", "cnv_read"));
	const close = shown[0]?.close;
	await act(async () => resolveRead({ isSuccess: true, data: { items: [{ id: "cnv_read", unreadCount: 0 }] } }));
	expect(close).not.toHaveBeenCalled();
});

test("a closed notification from the previous account cannot open after switching", async () => {
	const open = vi.fn();
	const chat = (personId: string) => <MessageNotifications personId={personId} conversationId={null} onOpen={open} />;
	const view = render(chat("A"));
	await act(async () => send("notice", "cnv_read"));
	view.rerender(chat("B"));
	window.focus = vi.fn();
	(shown[0] as unknown as { onclick: () => void }).onclick();
	expect(open).not.toHaveBeenCalled();
});

test("the socket fallback respects the browser notification switch", async () => {
	page.enabled = false;
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	await act(async () => send("turned-off"));
	expect(shown).toHaveLength(0);
});

test("tasks always use the portrait, with an explicit task symbol only in the title", async () => {
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	for (const id of ["task", "plain"]) {
		await act(async () =>
			page.listener?.({
				type: "notification.created",
				at: "2026-12-14T01:00:00Z",
				eventId: id,
				notification: {
					id,
					kind: "bot_reply",
					conversationId: "cnv_task",
					senderKind: "bot",
					senderName: "Lin",
					preview: "full",
					senderAvatarUrl: "/files/test.png",
					itemId: id,
					taskTitle: "Trip",
					...(id === "task" ? { taskIconId: "travel" as const, taskSymbol: "✈️" } : {}),
					body: "Ready",
				},
			}),
		);
	}
	expect(shown[0]?.title).toBe("Lin · ✈️ Trip");
	expect(shown[1]?.title).toBe("Lin · Trip");
	expect(shown[0]?.options?.icon).toBe("/files/test.png");
	expect(shown[1]?.options?.icon).toBe("/files/test.png");
	for (const alert of shown) expect(alert.options?.badge).toBe("/icon-192.png");
});

test("system headings respect the server's short name, omitted context and hidden subjects", async () => {
	const profileFor = vi.fn(() => ({ displayName: "非常长的通讯录姓名不会回填进标题", avatarUrl: "/files/icon.png" }));
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} profileFor={profileFor} />);
	for (const row of [
		{ id: "omitted", itemId: "task" },
		{ id: "duplicate", taskTitle: "小林" },
		{ id: "hidden", preview: "hidden" as const, conversationTitle: "私人群名" },
		{ id: "short", taskTitle: "行程安排…" },
	]) {
		await act(async () =>
			page.listener?.({
				type: "notification.created",
				at: "2026-12-26T01:00:00Z",
				eventId: row.id,
				notification: {
					kind: "bot_reply",
					conversationId: "cnv_task",
					senderId: "bot",
					senderKind: "bot",
					senderName: "小林",
					preview: "full",
					body: "已完成",
					...row,
				},
			}),
		);
	}
	expect(shown.map((n) => n.title)).toEqual(["小林", "小林", "小林", "小林 · 行程安排…"]);
	expect(shown[2]?.options?.body).toBe("messages.newMessage");
});
