// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import type { ServerEvent } from "@yonder/protocol";
import { beforeEach, expect, test, vi } from "vitest";
import { MessageNotifications } from "./message-notifications.tsx";

const page = vi.hoisted(() => ({
	foreground: false,
	subscribed: false,
	listener: undefined as ((event: ServerEvent) => void) | undefined,
	pushOpen: undefined as ((id: string) => void) | undefined,
	sound: vi.fn(async () => {}),
}));
vi.mock("@yonder/ui-data", () => ({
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
vi.mock("../lib/message-sound.ts", () => ({ playMessageSound: page.sound }));
vi.mock("../lib/web-push.ts", () => ({
	hasWebPushSubscription: async () => page.subscribed,
	listenWebPushOpen: (callback: (id: string) => void) => {
		page.pushOpen = callback;
		return () => {};
	},
}));

const shown: { title: string; options?: NotificationOptions | undefined; close: () => void }[] = [];

beforeEach(() => {
	shown.length = 0;
	page.foreground = false;
	page.subscribed = false;
	page.sound.mockClear();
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
		close() {}
	}
	vi.stubGlobal("Notification", FakeNotification);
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
			messageId: "msg_chat",
			senderName: "Friend",
			senderKind: "person",
			body: "See you at nine.",
		},
	});

test("a background tab without a Web Push subscription presents the notification and plays the sound", async () => {
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	await act(async () => send("one"));
	expect(shown).toHaveLength(1);
	expect(shown[0]?.title).toBe("Friend");
	expect(page.sound).toHaveBeenCalledTimes(1);
});

test("a tab whose browser holds a Web Push subscription leaves the notification to the service worker", async () => {
	page.subscribed = true;
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	await act(async () => send("two"));
	expect(shown).toHaveLength(0);
	expect(page.sound).not.toHaveBeenCalled();
});

test("a focused tab shows nothing and stays silent", async () => {
	page.foreground = true;
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	await act(async () => send("three"));
	expect(shown).toHaveLength(0);
	expect(page.sound).not.toHaveBeenCalled();
});

test("clicking the browser notification and tapping a Web Push one both open the conversation", async () => {
	const onOpen = vi.fn();
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={onOpen} />);
	await act(async () => send("four", "cnv_click"));
	window.focus = vi.fn();
	(shown[0] as unknown as { onclick: () => void }).onclick();
	page.pushOpen?.("cnv_push");
	expect(onOpen.mock.calls).toEqual([["cnv_click"], ["cnv_push"]]);
});

test("a read conversation takes its shown browser notification down", async () => {
	const close = vi.spyOn(Notification.prototype, "close");
	render(<MessageNotifications personId="mem_owner" conversationId={null} onOpen={vi.fn()} />);
	await act(async () => send("five", "cnv_read"));
	await act(async () =>
		page.listener?.({
			type: "conversation.state_changed",
			at: "2026-11-29T00:00:00Z",
			eventId: "state",
			conversationId: "cnv_read",
		}),
	);
	expect(close).toHaveBeenCalledTimes(1);
});
