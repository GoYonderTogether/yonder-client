import type { MessageNotification, NotificationOutcome, ServerEvent } from "@yonder/protocol";
import { useData } from "@yonder/ui-data";
import { useEffect, useEffectEvent, useRef } from "react";
import { useTranslation } from "react-i18next";
import { isForeground, subscribeForeground } from "../lib/foreground.ts";
import { isTauri } from "../lib/keychain.ts";
import { messageSoundEnabled } from "../lib/message-sound.ts";
import {
	dismissDesktopNotification,
	isNativeMobileNotifications,
	listenNativeNotificationOpen,
	showDesktopNotification,
} from "../lib/native-notifications.ts";
import { isMacDesktopShell } from "../lib/platform.ts";
import { hasWebPushSubscription, listenWebPushOpen } from "../lib/web-push.ts";
import { MAIN_BOT_PATH } from "./use-phone-tabs.ts";

export function notificationDestination(id: string, itemId: string | undefined, primaryId: string | undefined): string {
	if (itemId) return `/tasks/${encodeURIComponent(itemId)}`;
	return id === primaryId ? MAIN_BOT_PATH : `/messages/${encodeURIComponent(id)}`;
}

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
	isChatConversation,
	onOpen,
}: {
	personId: string | undefined;
	/** The conversation on screen, when the person is in a chat. */
	conversationId: string | null;
	isChatConversation?: (id: string) => boolean;
	onOpen: (conversationId: string, itemId?: string) => void;
}) {
	const { t } = useTranslation();
	const { api, realtime, storage } = useData();
	const active = useRef(false);
	const seen = useRef(new Set<string>());
	// Each shown notice with the conversation it belongs to, so a read can take it down.
	const browserNotices = useRef(new Map<Notification, string>());
	const current = useRef(conversationId);
	useEffect(() => {
		current.current = conversationId;
	}, [conversationId]);
	const receive = useEffectEvent((notification: MessageNotification) => {
		if (!personId || !remember(seen.current, notification.id)) return;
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
			...(notification.itemId ? { itemId: notification.itemId } : {}),
		};
		const sound = messageSoundEnabled(storage);
		if (isTauri()) {
			// APNs and FCM own mobile delivery. Desktop requests include sound in the system notification.
			if (!phone) void showDesktopNotification({ title, body, ...target, sound }).catch(() => {});
			return;
		}
		if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
		const show = async () => {
			if (!active.current || isForeground() || Notification.permission !== "granted") return;
			const options = { body, tag: notification.id, silent: !sound };
			try {
				const notice = new Notification(title, options);
				browserNotices.current.set(notice, notification.conversationId ?? "");
				notice.onclose = () => browserNotices.current.delete(notice);
				notice.onclick = () => {
					window.focus();
					openFromSystem(notification.conversationId ?? "", notification.itemId);
					notice.close();
				};
			} catch {
				// Mobile browsers can require a service worker even when the page received the event.
				await navigator.serviceWorker
					?.getRegistration("/")
					.then((registration) => {
						if (!active.current || isForeground() || Notification.permission !== "granted") return;
						return registration?.showNotification(title, {
							...options,
							icon: "/icon-192.png",
							data: {
								conversationId: target.conversationId,
								socketRecipient: personId,
								...(target.itemId ? { itemId: target.itemId } : {}),
							},
						});
					})
					.catch(() => {});
			}
		};
		const present = () => {
			if (navigator.locks) {
				void navigator.locks
					.request(foregroundLock(personId), { ifAvailable: true }, (lock) => (lock ? show() : undefined))
					.catch(show);
			} else {
				void show();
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
	const openFromSystem = useEffectEvent((target: string, itemId?: string) => {
		if (!personId) return;
		if (itemId) onOpen(target, itemId);
		else if (target) onOpen(target);
	});
	const receiveTask = useEffectEvent(async (event: ServerEvent) => {
		if (!isMacDesktopShell() || isNativeMobileNotifications()) return;
		const report = (itemId: string, conversationId: string, ending: string, outcome: NotificationOutcome) =>
			receive({
				id: `task:${itemId}:${ending}`,
				kind: "item_ended",
				itemId,
				conversationId,
				senderName: t("nav.tasks"),
				senderKind: "system",
				outcome,
				body: "",
			});
		if (event.type === "subtask.updated") {
			const { id, conversationId, status } = event.subtask;
			if (taskNotificationOutcome(status)) report(id, conversationId, status, status);
		} else if (event.type === "run.updated") {
			const { id, conversationId, status, userMessageId, messageId } = event.run;
			if (
				!userMessageId ||
				(status === "completed" && Boolean(messageId)) ||
				!taskNotificationOutcome(status) ||
				isChatConversation?.(conversationId) ||
				!remember(seen.current, `run:${id}:${status}`) ||
				isForeground()
			)
				return;
			// A manual task's item id is its private conversation id. Confirm its settled state
			// with the owner-scoped item API; an ordinary chat run has no such item.
			const item = await api.item(conversationId).catch(() => null);
			if (active.current && item?.source === "conversation" && item.state === status && item.endedAt)
				report(item.id, item.conversationId, item.endedAt, status);
		}
	});
	// A read on another device (or this one) takes down what was shown for that conversation.
	const dismiss = useEffectEvent((target: string) => {
		for (const [notice, id] of browserNotices.current) {
			if (id !== target) continue;
			notice.close();
			browserNotices.current.delete(notice);
		}
		if (isTauri()) void dismissDesktopNotification(target).catch(() => {});
		else if (personId) void closeWorkerNotices(personId, target);
	});

	useEffect(() => {
		if (!personId) return;
		active.current = true;
		const releaseLock = isTauri() ? undefined : holdForegroundLock(personId);
		const openNotices = browserNotices.current;
		const unsubscribe = realtime.subscribeEvents((event) => {
			if (event.type === "notification.created") receive(event.notification);
			else if (event.type === "conversation.state_changed") dismiss(event.conversationId);
			else if (event.type === "run.updated" || event.type === "subtask.updated") void receiveTask(event);
		});
		return () => {
			active.current = false;
			releaseLock?.();
			unsubscribe();
			for (const notice of openNotices.keys()) notice.close();
			openNotices.clear();
			if (!isTauri()) void closeWorkerNotices(personId);
		};
	}, [realtime, personId]);
	useEffect(() => {
		if (!personId || !isTauri()) return;
		let active = true;
		let unlisten: (() => void) | undefined;
		void listenNativeNotificationOpen(({ conversationId, itemId }) => {
			if (active) openFromSystem(conversationId, itemId);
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
		return listenWebPushOpen((id, itemId) => openFromSystem(id, itemId));
	}, [personId]);

	return null;
}

async function closeWorkerNotices(personId: string, conversationId?: string) {
	try {
		const registration = await navigator.serviceWorker?.getRegistration("/");
		for (const notice of (await registration?.getNotifications()) ?? []) {
			if (
				notice.data?.socketRecipient === personId &&
				(conversationId === undefined || notice.data.conversationId === conversationId)
			)
				notice.close();
		}
	} catch {}
}

function taskNotificationOutcome(status: string): status is NotificationOutcome {
	return status === "completed" || status === "failed" || status === "waiting_user";
}

function remember(seen: Set<string>, id: string): boolean {
	if (seen.has(id)) return false;
	seen.add(id);
	const first = seen.values().next().value;
	if (seen.size > 100 && first !== undefined) seen.delete(first);
	return true;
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
