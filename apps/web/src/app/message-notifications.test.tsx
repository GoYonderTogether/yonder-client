// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import type { ServerEvent } from "@yonder/protocol";
import { expect, test, vi } from "vitest";
import { MessageNotifications } from "./message-notifications.tsx";

const desktop = vi.hoisted(() => ({
	foreground: true,
	listener: undefined as ((event: ServerEvent) => void) | undefined,
	show: vi.fn(async () => true),
	dismiss: vi.fn(async () => {}),
	sound: vi.fn(async () => {}),
	open: undefined as ((target: Record<string, string>) => void) | undefined,
}));
vi.mock("@yonder/ui-data", () => ({
	useData: () => ({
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
vi.mock("../lib/native-notifications.ts", () => ({
	isNativeMobileNotifications: () => false,
	listenNativeNotificationOpen: async (callback: (target: Record<string, string>) => void) => {
		desktop.open = callback;
		return () => {};
	},
	showDesktopNotification: desktop.show,
	dismissDesktopNotification: desktop.dismiss,
}));
vi.mock("../lib/message-sound.ts", () => ({ playMessageSound: desktop.sound }));
vi.mock("../lib/web-push.ts", () => ({
	hasWebPushSubscription: async () => false,
	listenWebPushOpen: () => () => {},
}));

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
	});
	// The sound goes with a notification that was actually shown, never with a suppressed one.
	expect(desktop.sound).toHaveBeenCalledTimes(1);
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
