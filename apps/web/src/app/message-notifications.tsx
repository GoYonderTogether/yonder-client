import type { MessageNotification } from "@yonder/protocol";
import { useConversations, useData } from "@yonder/ui-data";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useTopNoticeTarget } from "../features/shared/notice.tsx";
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
import { hasWebPushSubscription, listenWebPushOpen, webPushEnabled } from "../lib/web-push.ts";
import { NotificationPreview, type ProfileLookup, previewFor } from "./notification-preview.tsx";
import { MAIN_BOT_PATH } from "./use-phone-tabs.ts";
import { webNotificationArtwork } from "./web-notification-artwork.ts";

export function notificationDestination(id: string, itemId: string | undefined, primaryId: string | undefined): string {
	if (itemId) return `/tasks/${encodeURIComponent(itemId)}`;
	return id === primaryId ? MAIN_BOT_PATH : `/messages/${encodeURIComponent(id)}`;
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
	onOpen: (conversationId: string, itemId?: string) => void;
}) {
	const { t } = useTranslation();
	const { realtime, storage } = useData();
	const { refetch } = useConversations();
	const seen = useRef(new Set<string>());
	// Each shown notice with the conversation it belongs to, so a read can take it down.
	const browserNotices = useRef(new Map<Notification, string>());
	const viewport = useTopNoticeTarget();
	const [banner, setBanner] = useState<{
		id: string;
		preview: ReturnType<typeof previewFor>;
		conversationId: string;
		itemId?: string;
	}>();
	useEffect(() => {
		if (!banner) return;
		if (banner.conversationId === conversationId) {
			setBanner(undefined);
			return;
		}
		const hide = () => setBanner(undefined);
		const timer = window.setTimeout(hide, 5000);
		const stop = subscribeForeground(() => {
			if (!isForeground()) hide();
		});
		return () => {
			window.clearTimeout(timer);
			stop();
		};
	}, [banner, conversationId]);
	const receive = useEffectEvent((notification: MessageNotification, session: AbortSignal) => {
		if (!personId) return;
		const phone = isNativeMobileNotifications();
		const foreground = isForeground();
		const preview = previewFor(
			notification,
			foreground,
			profileFor,
			t(notification.preview === "hidden" ? "messages.newMessage" : fallbackBody(notification)),
			t("nav.tasks"),
		);
		const target = {
			notificationId: notification.id,
			conversationId: notification.conversationId ?? "",
			messageId: notification.messageId ?? "",
			recipientMemberId: personId,
			...(notification.itemId ? { itemId: notification.itemId } : {}),
		};
		if (foreground) {
			if (target.conversationId && target.conversationId !== conversationId)
				setBanner({ ...target, id: notification.id, preview });
			return;
		}
		const { title, body } = preview;
		const sound = messageSoundEnabled(storage);
		if (isTauri()) {
			// APNs and FCM own mobile delivery. Desktop requests include sound in the system notification.
			if (!phone)
				void showDesktopNotification({
					title,
					body,
					...target,
					sound,
					...(isMacDesktopShell() &&
					notification.preview === "full" &&
					notification.senderKind === "bot" &&
					notification.senderId &&
					notification.messageId &&
					notification.conversationId &&
					notification.id !== "notification-test"
						? { bot: { senderId: notification.senderId, avatarUrl: preview.avatarUrl } }
						: {}),
				}).catch(() => {});
			return;
		}
		if (typeof Notification === "undefined" || Notification.permission !== "granted" || !webPushEnabled()) return;
		const show = async () => {
			if (session.aborted || isForeground() || Notification.permission !== "granted" || !webPushEnabled()) return;
			const options = { body, tag: notification.id, silent: !sound, ...webNotificationArtwork(preview) };
			try {
				const notice = new Notification(title, options);
				browserNotices.current.set(notice, notification.conversationId ?? "");
				notice.onclose = () => browserNotices.current.delete(notice);
				notice.onclick = () => {
					if (session.aborted) return;
					window.focus();
					openFromSystem(notification.conversationId ?? "", notification.itemId, personId);
					notice.close();
				};
			} catch {
				// Mobile browsers can require a service worker even when the page received the event.
				await navigator.serviceWorker
					?.getRegistration("/")
					.then((registration) => {
						if (session.aborted || isForeground() || Notification.permission !== "granted" || !webPushEnabled()) return;
						return registration?.showNotification(title, {
							...options,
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
	const openFromSystem = useEffectEvent((target: string, itemId?: string, recipient?: string) => {
		if (!personId || (recipient && recipient !== personId)) return;
		if (itemId) onOpen(target, itemId);
		else if (target) onOpen(target);
	});
	// A read on another device (or this one) takes down what was shown for that conversation.
	const dismiss = useEffectEvent((target: string) => {
		setBanner((notice) => (notice?.conversationId === target ? undefined : notice));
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
		void listenNativeNotificationOpen(({ conversationId, itemId, recipientMemberId }) => {
			if (active) openFromSystem(conversationId, itemId, recipientMemberId);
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
		return listenWebPushOpen((id, itemId, recipient) => openFromSystem(id, itemId, recipient));
	}, [personId]);

	if (!viewport || !banner || banner.conversationId === conversationId) return null;
	return createPortal(
		<div role="status" aria-atomic="true">
			<button
				key={banner.id}
				type="button"
				className="app-notice-surface notification-banner pointer-events-auto w-full items-center text-start"
				onClick={() => {
					setBanner(undefined);
					if (banner.itemId) onOpen(banner.conversationId, banner.itemId);
					else onOpen(banner.conversationId);
				}}
			>
				<NotificationPreview preview={banner.preview} />
			</button>
		</div>,
		viewport,
	);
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
