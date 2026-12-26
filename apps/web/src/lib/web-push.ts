/**
 * Web Push for the browser app (docs/notifications.md 第二节). A browser gets a push only while the
 * tab is closed or in the background; an open, focused tab already has the message on its socket.
 * The same registration serves the installed web app, independently of notification permission.
 */
import type { PushTokenRegistration } from "@yonder/protocol";

const SCOPE = "/";
const WORKER = "/push-sw.js";
// Browser permission survives unsubscribe. Remember a deliberate opt-out across focus and reconnect.
const DISABLED = "yonder:web-push-disabled";
let disabled = false;
export function webPushEnabled(): boolean {
	try {
		return localStorage.getItem(DISABLED) !== "1";
	} catch {
		return !disabled;
	}
}
function setDisabled(next: boolean) {
	disabled = next;
	try {
		if (next) localStorage.setItem(DISABLED, "1");
		else localStorage.removeItem(DISABLED);
	} catch {
		// Session fallback for storage-restricted windows.
	}
}

export function registerWebAppWorker(): Promise<ServiceWorkerRegistration> {
	// Always request the current worker. Returning visitors can have an older worker at this scope.
	return navigator.serviceWorker.register(WORKER, { scope: SCOPE });
}

/** Whether this browser can receive Web Push at all (a secure context with the Push API). */
export function webPushSupported(): boolean {
	return (
		typeof window !== "undefined" &&
		window.isSecureContext &&
		"serviceWorker" in navigator &&
		"PushManager" in window &&
		"Notification" in window
	);
}

/** Notification.requestPermission, which some browsers only allow from a direct gesture. */
export async function requestBrowserNotificationPermission(): Promise<NotificationPermission> {
	if (!("Notification" in window)) return "denied";
	setDisabled(false);
	if (Notification.permission !== "default") return Notification.permission;
	return Notification.requestPermission();
}

export function browserNotificationPermission(): NotificationPermission {
	return typeof Notification === "undefined"
		? "denied"
		: !webPushEnabled() && Notification.permission === "granted"
			? "default"
			: Notification.permission;
}

function decodeBase64url(value: string): ArrayBuffer {
	const padded = value.replaceAll("-", "+").replaceAll("_", "/");
	const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
	const bytes = new Uint8Array(new ArrayBuffer(binary.length));
	for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
	return bytes.buffer;
}

/**
 * The browser's subscription, as the server stores it. Returns null when the browser cannot
 * subscribe (no permission, no Push API, or a push service that refused).
 */
export async function subscribeWebPush(publicKey: string): Promise<PushTokenRegistration | null> {
	if (!webPushSupported() || browserNotificationPermission() !== "granted") return null;
	const registration = await registerWebAppWorker();
	// A failed worker install can leave ready pending forever. Free the retry path.
	let timer: number | undefined;
	try {
		const ready = await Promise.race([
			navigator.serviceWorker.ready,
			new Promise<null>((resolve) => {
				timer = window.setTimeout(() => resolve(null), 10000);
			}),
		]);
		if (!ready || browserNotificationPermission() !== "granted") return null;
	} finally {
		window.clearTimeout(timer);
	}
	const existing = await registration.pushManager.getSubscription();
	const key = decodeBase64url(publicKey);
	const bound = existing?.options?.applicationServerKey;
	const expected = new Uint8Array(key);
	// Keep an existing subscription intact if the server advertises a different VAPID pair.
	if (
		bound &&
		(bound.byteLength !== key.byteLength || new Uint8Array(bound).some((byte, index) => byte !== expected[index]))
	)
		return null;
	const subscription =
		existing ??
		(await registration.pushManager.subscribe({
			userVisibleOnly: true,
			applicationServerKey: key,
		}));
	const json = subscription.toJSON();
	const p256dh = json.keys?.p256dh;
	const auth = json.keys?.auth;
	if (!p256dh || !auth) return null;
	return { provider: "webpush", token: subscription.endpoint, keys: { p256dh, auth } };
}

/** Drop the subscription. The caller removes the server row, and the web app keeps its worker. */
export async function unsubscribeWebPush(): Promise<void> {
	setDisabled(true);
	confirmWebPush(undefined);
	if (!webPushSupported()) return;
	// Even if the browser cannot remove its copy, the login must still unregister.
	try {
		const registration = await navigator.serviceWorker.getRegistration(SCOPE);
		const subscription = await registration?.pushManager.getSubscription();
		await subscription?.unsubscribe();
	} catch {
		// The local opt-out prevents renewed enrollment on focus or reconnect.
	}
}

/** A tap on a pushed notification, forwarded by the worker to the open window. */
export function listenWebPushOpen(
	onOpen: (conversationId: string, itemId?: string, recipient?: string, messageId?: string) => void,
): () => void {
	if (!navigator.serviceWorker) return () => {};
	const prefix = "#notification?";
	if (location.hash.startsWith(prefix)) {
		const target = new URLSearchParams(location.hash.slice(prefix.length));
		history.replaceState(history.state, "", location.pathname + location.search);
		const recipient = target.get("recipientMemberId");
		const id = target.get("conversationId");
		const message = target.get("messageId");
		if (id && recipient && message) onOpen(id, target.get("itemId") || undefined, recipient, message);
	}
	const listener = (event: MessageEvent) => {
		if (event.data?.type !== "notification.open") return;
		const id = event.data.conversationId;
		const itemId = event.data.itemId;
		const recipient = event.data.recipientMemberId;
		onOpen(
			typeof id === "string" ? id : "",
			typeof itemId === "string" ? itemId : undefined,
			typeof recipient === "string" ? recipient : undefined,
			typeof event.data.messageId === "string" ? event.data.messageId : undefined,
		);
	};
	navigator.serviceWorker.addEventListener("message", listener);
	return () => navigator.serviceWorker.removeEventListener("message", listener);
}

// A subscription survives logout, a disabled push service and even a failed registration.
// Only a successful registration for the current session can suppress the socket fallback.
let confirmedEndpoint: string | undefined;
export function confirmWebPush(endpoint: string | undefined) {
	confirmedEndpoint = endpoint;
}

export async function hasWebPushSubscription(): Promise<boolean> {
	if (!confirmedEndpoint || !webPushSupported() || !navigator.serviceWorker?.controller) return false;
	try {
		const registration = await navigator.serviceWorker.getRegistration(SCOPE);
		const endpoint = (await registration?.pushManager.getSubscription())?.endpoint;
		return !!endpoint && endpoint === confirmedEndpoint;
	} catch {
		return false;
	}
}
