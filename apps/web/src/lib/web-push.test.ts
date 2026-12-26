// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
	browserNotificationPermission,
	confirmWebPush,
	hasWebPushSubscription,
	listenWebPushOpen,
	requestBrowserNotificationPermission,
	subscribeWebPush,
	unsubscribeWebPush,
} from "./web-push.ts";

const subscribe = vi.fn();
const subscription = {
	endpoint: "https://example.invalid/push",
	options: { applicationServerKey: new Uint8Array([1, 2, 3]).buffer },
	unsubscribe: async () => true,
	toJSON: () => ({ keys: { p256dh: "key", auth: "auth" } }),
};
const registration = { pushManager: { getSubscription: async () => subscription, subscribe } };
const serviceWorker = Object.assign(new EventTarget(), {
	controller: {},
	ready: Promise.resolve(registration),
	register: async () => registration,
	getRegistration: async () => registration,
});
beforeEach(() => {
	vi.stubGlobal("isSecureContext", true);
	vi.stubGlobal("Notification", { permission: "granted" });
	vi.stubGlobal("PushManager", {});
	vi.stubGlobal("navigator", { serviceWorker });
});
afterEach(() => {
	confirmWebPush(undefined);
	vi.unstubAllGlobals();
});
test("an existing subscription never suppresses local notices until this login registers it", async () => {
	expect(await hasWebPushSubscription()).toBe(false);
	confirmWebPush(subscription.endpoint);
	expect(await hasWebPushSubscription()).toBe(true);
	confirmWebPush("https://example.invalid/retired");
	expect(await hasWebPushSubscription()).toBe(false);
});
test("a stale application key falls back without cancelling or replacing the browser subscription", async () => {
	expect(await subscribeWebPush("BAUG")).toBeNull();
	expect(await subscribeWebPush("AQID")).toMatchObject({ provider: "webpush", token: subscription.endpoint });
	expect(subscribe).not.toHaveBeenCalled();
});
test("an open event carries the original recipient as well as the item", () => {
	const open = vi.fn();
	const release = listenWebPushOpen(open);
	serviceWorker.dispatchEvent(
		new MessageEvent("message", {
			data: {
				type: "notification.open",
				conversationId: "conversation",
				itemId: "item",
				recipientMemberId: "person",
				messageId: "message",
			},
		}),
	);
	release();
	expect(open).toHaveBeenCalledExactlyOnceWith("conversation", "item", "person", "message");
});

test("explicitly turning off Web Push survives reconnection despite granted browser permissions", async () => {
	await unsubscribeWebPush();
	expect(browserNotificationPermission()).toBe("default");
	expect(await subscribeWebPush("AQID")).toBeNull();
	expect(await requestBrowserNotificationPermission()).toBe("granted");
	expect(browserNotificationPermission()).toBe("granted");
});

test("a stalled worker cannot hold enrollment indefinitely", async () => {
	vi.useFakeTimers();
	try {
		vi.stubGlobal("navigator", { serviceWorker: { ...serviceWorker, ready: new Promise(() => {}) } });
		const attempt = subscribeWebPush("AQID");
		await vi.advanceTimersByTimeAsync(10001);
		expect(await attempt).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

test("a cold notification is consumed once, including the account and message", () => {
	const open = vi.fn();
	history.replaceState(null, "", "/ai#notification?recipientMemberId=me&conversationId=c&messageId=m");
	listenWebPushOpen(open)();
	listenWebPushOpen(open)();
	expect(open).toHaveBeenCalledExactlyOnceWith("c", undefined, "me", "m");
	expect(location.hash).toBe("");
});
