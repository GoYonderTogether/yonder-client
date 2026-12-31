import { newestReadableMessage } from "@yonder/chat-model";
import type { Conversation, Message, MessageNotification, ServerEvent } from "@yonder/protocol";
import { useConversations, useData } from "@yonder/ui-data";
import { useEffect, useEffectEvent, useRef } from "react";
import { useTranslation } from "react-i18next";
import { isForeground, subscribeForeground } from "../lib/foreground.ts";
import { haptic } from "../lib/haptics.ts";
import { isTauri } from "../lib/keychain.ts";
import { messageSoundEnabled } from "../lib/message-sound.ts";
import {
	dismissDesktopNotification,
	isNativeMobileNotifications,
	listenNativeNotificationOpen,
	showDesktopNotification,
} from "../lib/native-notifications.ts";
import { hasWebPushSubscription, listenWebPushOpen, webPushEnabled } from "../lib/web-push.ts";
import { type ProfileLookup, previewFor } from "./notification-preview.tsx";
import { MAIN_BOT_PATH } from "./use-phone-tabs.ts";
import { webNotificationArtwork } from "./web-notification-artwork.ts";

export function notificationDestination(id: string, itemId: string | undefined, primaryId: string | undefined): string {
	if (itemId) return `/tasks/${encodeURIComponent(itemId)}`;
	return id === primaryId ? MAIN_BOT_PATH : `/messages/${encodeURIComponent(id)}`;
}

/** A phone can receive a live chat message without a separate notification being sent. */
export function useIncomingMessageHaptic(
	personId: string | undefined,
	conversation: Conversation | undefined,
	items: readonly Message[] | undefined,
	canRead: () => boolean,
) {
	const { realtime } = useData();
	const conversationId =
		conversation?.muted || conversation?.kind === "system" || conversation?.visit?.role === "host"
			? undefined
			: conversation?.id;
	const incoming = useRef(new Set<string>());
	const last = useRef(-Infinity);
	const receive = useEffectEvent((event: ServerEvent, streams: Set<string>) => {
		if (event.type !== "message.created" && event.type !== "message.updated") return;
		const { message } = event;
		if (!items || message.conversationId !== conversationId || message.type !== "text" || message.senderId === personId)
			return;
		if (message.streaming) {
			// A whole reply can arrive between two renders.
			remember(streams, message.id);
			return;
		}
		const streamed = streams.delete(message.id);
		if (!(items.length ? canRead() : isForeground())) return;
		const previous = items.findLast((item) => item.id === message.id);
		if (previous && !previous.streaming) return;
		if (event.type === "message.updated" && (!message.readableAt || !(streamed || previous?.streaming))) return;
		remember(incoming.current, message.id);
	});
	useEffect(() => {
		if (!personId || !conversationId || !isNativeMobileNotifications()) return;
		const streams = new Set<string>();
		const unsubscribe = realtime.subscribeEvents((event) => receive(event, streams));
		return () => {
			incoming.current.clear();
			unsubscribe();
		};
	}, [realtime, personId, conversationId]);
	// Check the committed chat, including its first bubble, before giving feedback.
	useEffect(() => {
		const pending = incoming.current;
		if (!pending.size) return;
		const delivered = items?.filter(
			(message) =>
				pending.has(message.id) &&
				!message.recalled &&
				!message.editedAt &&
				!message.scheduleNotice &&
				!message.burstNotice &&
				!message.connectorIntake &&
				(!message.run || message.run.status === "completed"),
		);
		pending.clear();
		if (!personId || !delivered || !canRead() || !newestReadableMessage(delivered, personId, { agentCards: true }))
			return;
		const now = performance.now();
		if (now - last.current >= 800) haptic("light");
		last.current = now;
	}, [items, personId, canRead]);
}

/** Only user-facing deliveries reach this surface. Internal work events never create a second alert. */
export function MessageNotifications({
	personId,
	conversationId,
	profileFor,
	onOpen,
}: {
	personId: string | undefined;
	/** The conversation on screen, when the person is in a chat. */
	conversationId: string | null;
	profileFor?: ProfileLookup;
	onOpen: (conversationId: string, itemId?: string, messageId?: string) => void;
}) {
	const { t } = useTranslation();
	const { realtime, storage } = useData();
	const { refetch } = useConversations();
	const seen = useRef(new Set<string>());
	// Each shown notice with the conversation it belongs to, so a read can take it down.
	const browserNotices = useRef(new Map<Notification, string>());
	const receive = useEffectEvent((notification: MessageNotification, session: AbortSignal) => {
		if (!personId) return;
		const phone = isNativeMobileNotifications();
		const foreground = isForeground();
		const target = {
			notificationId: notification.id,
			conversationId: notification.conversationId ?? "",
			messageId: notification.messageId ?? "",
			recipientMemberId: personId,
			...(notification.itemId ? { itemId: notification.itemId } : {}),
		};
		if (foreground && target.conversationId && target.conversationId === conversationId) return;
		// APNs and FCM own mobile delivery in both foreground and background.
		if (phone) return;
		const preview = previewFor(
			notification,
			profileFor,
			t(notification.preview === "hidden" ? "messages.newMessage" : fallbackBody(notification)),
		);
		const { title, body } = preview;
		const sound = foreground ? false : messageSoundEnabled(storage);
		if (isTauri()) {
			void showDesktopNotification({
				title,
				body,
				...target,
				sound,
				...(notification.senderKind === "bot" && notification.senderId && notification.id !== "notification-test"
					? {
							bot: {
								senderId: notification.senderId,
								...(preview.avatarUrl ? { avatarUrl: preview.avatarUrl } : {}),
							},
						}
					: {}),
			}).catch(() => {});
			return;
		}
		if (typeof Notification === "undefined" || Notification.permission !== "granted" || !webPushEnabled()) return;
		const show = async () => {
			if (session.aborted || Notification.permission !== "granted" || !webPushEnabled()) return;
			const options = { body, tag: notification.id, silent: !sound, ...webNotificationArtwork(preview) };
			try {
				const notice = new Notification(title, options);
				browserNotices.current.set(notice, notification.conversationId ?? "");
				notice.onclose = () => browserNotices.current.delete(notice);
				notice.onclick = () => {
					if (session.aborted) return;
					window.focus();
					openFromSystem(notification.conversationId ?? "", notification.itemId, personId, notification.messageId);
					notice.close();
				};
			} catch {
				// Mobile browsers can require a service worker even when the page received the event.
				await navigator.serviceWorker
					?.getRegistration("/")
					.then((registration) => {
						if (session.aborted || Notification.permission !== "granted" || !webPushEnabled()) return;
						return registration?.showNotification(title, {
							...options,
							data: {
								conversationId: target.conversationId,
								socketRecipient: personId,
								messageId: target.messageId,
								...(target.itemId ? { itemId: target.itemId } : {}),
							},
						});
					})
					.catch(() => {});
			}
		};
		const present = () => {
			if (!foreground && navigator.locks) {
				void navigator.locks
					.request(foregroundLock(personId), { ifAvailable: true }, (lock) => (lock ? show() : undefined))
					.catch(show);
			} else {
				void show();
			}
		};
		if (foreground) {
			present();
			return;
		}
		// A browser that subscribed to Web Push lets the service worker present background pushes, so a
		// closed tab still hears; presenting it here too would show the same message twice.
		void hasWebPushSubscription().then((subscribed) => {
			if (!subscribed) present();
		});
	});
	const openFromSystem = useEffectEvent((target: string, itemId?: string, recipient?: string, messageId?: string) => {
		if (!personId || (recipient && recipient !== personId)) return;
		if (target || itemId) onOpen(target, itemId, messageId);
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
		const session = new AbortController();
		const releaseLock = isTauri() ? undefined : holdForegroundLock(personId);
		const openNotices = browserNotices.current;
		// State changes also report pins, new messages and partial reads. The realtime cache
		// handler already started a list refresh before this listener. Join it without restarting it.
		const pending = new Set<string>();
		let latest = 0;
		const confirmReads = async () => {
			const revision = ++latest;
			const result = await refetch({ cancelRefetch: false });
			if (revision !== latest || result.isFetching || session.signal.aborted) return; // A newer state event superseded this request.
			if (result.isSuccess) {
				for (const row of result.data.items) {
					if (pending.has(row.id) && row.unreadCount === 0) dismiss(row.id);
				}
			}
			pending.clear();
		};
		const unsubscribe = realtime.subscribeEvents((event) => {
			if (event.type === "notification.created") {
				if (!remember(seen.current, JSON.stringify([personId, event.notification.id]))) return;
				if (event.notification.conversationId) pending.delete(event.notification.conversationId);
				receive(event.notification, session.signal);
			} else if (event.type === "conversation.state_changed") {
				pending.add(event.conversationId);
				void confirmReads();
			}
		});
		return () => {
			session.abort();
			pending.clear();
			releaseLock?.();
			unsubscribe();
			for (const notice of openNotices.keys()) notice.close();
			openNotices.clear();
			if (!isTauri()) void closeWorkerNotices(personId);
		};
	}, [realtime, personId, refetch]);
	useEffect(() => {
		if (!personId || !isTauri()) return;
		let active = true;
		let unlisten: (() => void) | undefined;
		void listenNativeNotificationOpen(({ conversationId, itemId, recipientMemberId, messageId }) => {
			if (active) openFromSystem(conversationId, itemId, recipientMemberId, messageId);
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
		return listenWebPushOpen((...args) => openFromSystem(...args));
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
