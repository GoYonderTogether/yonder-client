import type { MessageNotification } from "@yonder/protocol";
import { useData } from "@yonder/ui-data";
import { useEffect, useEffectEvent, useRef } from "react";
import { useTranslation } from "react-i18next";
import { isForeground, subscribeForeground } from "../lib/foreground.ts";
import { isTauri } from "../lib/keychain.ts";
import { playMessageSound } from "../lib/message-sound.ts";
import {
	dismissDesktopNotification,
	isNativeMobileNotifications,
	listenNativeNotificationOpen,
	showDesktopNotification,
} from "../lib/native-notifications.ts";
import { hasWebPushSubscription, listenWebPushOpen } from "../lib/web-push.ts";

/**
 * Presents a notification the server pushed over the socket (docs/notifications.md 第二节).
 *
 * The server already decided what may be shown; this only decides whether *this* screen should
 * show it. A phone is quiet about the chat it is showing and speaks up about any other; a desk is
 * quiet whenever its window is in front, because the badge is enough there.
 */
export function MessageNotifications({
	personId,
	conversationId,
	onOpen,
}: {
	personId: string | undefined;
	/** The conversation on screen, when the person is in a chat. */
	conversationId: string | null;
	onOpen: (conversationId: string) => void;
}) {
	const { t } = useTranslation();
	const { realtime, storage } = useData();
	const active = useRef(false);
	const seen = useRef(new Set<string>());
	// Each shown notice with the conversation it belongs to, so a read can take it down.
	const browserNotices = useRef(new Map<Notification, string>());
	const current = useRef(conversationId);
	useEffect(() => {
		current.current = conversationId;
	}, [conversationId]);
	const receive = useEffectEvent((notification: MessageNotification) => {
		if (!personId || seen.current.has(notification.id)) return;
		seen.current.add(notification.id);
		if (seen.current.size > 100) {
			const first = seen.current.values().next().value;
			if (first) seen.current.delete(first);
		}
		const phone = isNativeMobileNotifications();
		// A phone showing this very conversation needs nothing; a desk in front needs nothing either.
		if (phone) {
			if (isForeground() && notification.conversationId === current.current) return;
		} else if (isForeground()) return;
		const title =
			notification.conversationTitle && notification.senderKind !== "bot"
				? `${notification.senderName} · ${notification.conversationTitle}`
				: notification.senderName;
		const body = notification.body || t(fallbackBody(notification));
		const target = {
			notificationId: notification.id,
			conversationId: notification.conversationId ?? "",
			messageId: notification.messageId ?? "",
			recipientMemberId: personId,
		};
		if (isTauri()) {
			// A native mobile background event is presented by APNs or FCM; the desktop draws its own.
			if (!phone) {
				void showDesktopNotification({ title, body, ...target })
					.then((shown) => {
						if (shown) void playMessageSound(storage);
					})
					.catch(() => {});
			}
			return;
		}
		if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
		const show = () => {
			if (!active.current || isForeground() || Notification.permission !== "granted") return;
			try {
				const notice = new Notification(title, { body, tag: notification.id });
				browserNotices.current.set(notice, notification.conversationId ?? "");
				notice.onclose = () => browserNotices.current.delete(notice);
				void playMessageSound(storage);
				notice.onclick = () => {
					window.focus();
					onOpen(notification.conversationId ?? "");
					notice.close();
				};
			} catch {
				// The unread badge is available on browsers without system notification support.
			}
		};
		const present = () => {
			if (navigator.locks) {
				void navigator.locks
					.request(foregroundLock(personId), { ifAvailable: true }, (lock) => {
						if (lock) show();
					})
					.catch(show);
			} else {
				show();
			}
		};
		// A browser that subscribed to Web Push lets the service worker present it, so a closed tab
		// still hears; presenting it here too would show the same message twice. A browser without
		// a subscription has nobody else to do it.
		void hasWebPushSubscription().then((subscribed) => {
			if (!subscribed) present();
		});
	});
	// The person who taps a notification is the person signed in here, so the tap needs no recipient
	// check; it only needs someone to be signed in.
	const openFromSystem = useEffectEvent((target: string) => {
		if (!personId) return;
		onOpen(target);
	});
	// A read on another device (or this one) takes down what was shown for that conversation.
	const dismiss = useEffectEvent((target: string) => {
		for (const [notice, id] of browserNotices.current) {
			if (id !== target) continue;
			notice.close();
			browserNotices.current.delete(notice);
		}
		void dismissDesktopNotification(target).catch(() => {});
	});

	useEffect(() => {
		if (!personId) return;
		active.current = true;
		const releaseLock = isTauri() ? undefined : holdForegroundLock(personId);
		const openNotices = browserNotices.current;
		const unsubscribe = realtime.subscribeEvents((event) => {
			if (event.type === "notification.created") receive(event.notification);
			else if (event.type === "conversation.state_changed") dismiss(event.conversationId);
		});
		return () => {
			active.current = false;
			releaseLock?.();
			unsubscribe();
			for (const notice of openNotices.keys()) notice.close();
			openNotices.clear();
		};
	}, [realtime, personId]);
	useEffect(() => {
		if (!personId || !isTauri()) return;
		let active = true;
		let unlisten: (() => void) | undefined;
		void listenNativeNotificationOpen(({ conversationId }) => {
			if (active) openFromSystem(conversationId);
		})
			.then((dispose) => {
				if (active) unlisten = dispose;
				else dispose();
			})
			.catch(() => {});
		return () => {
			active = false;
			unlisten?.();
		};
	}, [personId]);
	// A tap on a Web Push notification, forwarded by the service worker.
	useEffect(() => {
		if (!personId || isTauri()) return;
		return listenWebPushOpen((id: string) => openFromSystem(id));
	}, [personId]);

	return null;
}

/**
 * The line shown when the server sent no text (the account hides content). An item that ended says
 * how it ended, because "finished" and "needs you" are different reasons to look.
 */
function fallbackBody(notification: MessageNotification): string {
	if (notification.kind === "item_ended") {
		return notification.outcome === "waiting_user"
			? "messages.itemWaiting"
			: notification.outcome === "failed"
				? "messages.itemFailed"
				: "messages.itemCompleted";
	}
	return notification.kind === "bot_reply" ? "messages.botReply" : "messages.newMessage";
}

const foregroundLock = (personId: string) => `yonder:notification-foreground:${personId}`;

/** Background tabs can present a system notice only if this account has no focused Yonder tab. */
function holdForegroundLock(personId: string) {
	const locks = navigator.locks;
	if (!locks) return;
	let release: (() => void) | undefined;
	const sync = () => {
		if (!isForeground()) {
			release?.();
			release = undefined;
		} else if (!release) {
			const held = new Promise<void>((resolve) => {
				release = resolve;
			});
			void locks.request(foregroundLock(personId), { mode: "shared" }, () => held).catch(() => {});
		}
	};
	const unsubscribe = subscribeForeground(sync);
	sync();
	return () => {
		unsubscribe();
		release?.();
	};
}
