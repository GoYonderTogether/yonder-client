/**
 * Message notifications, as one contract shared by the server and every client.
 *
 * The rules live in `yonder/docs/notifications.md`. This file is only the vocabulary: what a
 * notification says, which device it goes to, and the account setting that decides how much of the
 * message a push may show.
 */

/** What caused the notification. A client groups and de-duplicates by it. */
export type NotificationKind =
	/** Someone else wrote in a conversation: a person in a direct or group chat, or a stranger's visit. */
	| "message"
	/** A Bot finished a reply, a question card or a group answer. */
	| "bot_reply"
	/** An item ended: a subtask, a task session or a recording. `outcome` says how. */
	| "item_ended";

export type NotificationOutcome = "completed" | "failed" | "waiting_user";

/**
 * One notification, whether it arrives on the socket (`notification.created`) or as the body of a
 * push. `body` is already decided: a client shows it as given and never re-derives it from the
 * message, because the account's own `content` setting decided whether text may appear at all.
 */
export interface MessageNotification {
	id: string;
	kind: NotificationKind;
	/** The conversation to open. Absent only for a notification with nothing to open. */
	conversationId?: string;
	/** The message to focus, when the notification is about one. */
	messageId?: string;
	/** Whose words these are: the sender's display name, or the account's own Bot. */
	senderName: string;
	/** Older senders omit this. Only explicit full previews may enrich the notice from a cached profile. */
	preview?: NotificationContent;
	senderId?: string;
	senderAvatarUrl?: string;
	taskTitle?: string;
	taskIconId?: import("../chat/task-icons.ts").TaskIconId;
	/** Text-only equivalent for operating systems without inline task artwork. */
	taskSymbol?: string;
	/** WebSocket only. Never include this object in a native or browser system notification. */
	foregroundPreview?: {
		senderName: string;
		senderKind: "person" | "bot" | "system";
		senderId?: string;
		senderAvatarUrl?: string;
		conversationTitle?: string;
		taskTitle?: string;
		taskIconId?: import("../chat/task-icons.ts").TaskIconId;
		body: string;
	};
	/** The group's or the chat's title; absent for a direct chat with no title of its own. */
	conversationTitle?: string;
	senderKind: "person" | "bot" | "system";
	/** The notification's text, truncated to `NOTIFICATION_BODY_MAX`. */
	body: string;
	/** Items only: which outcome ended it, and the item to open. */
	outcome?: NotificationOutcome;
	itemId?: string;
}

/**
 * The data of the silent push the server sends to every registered device of an account when one of
 * its devices read a conversation (`POST /v1/conversations/:id/read`, or opening it). It shows
 * nothing: the app takes that conversation's delivered notifications down. It arrives as the push
 * `data` (FCM) or at the top level of the payload (APNs), next to `aps.badge`.
 *
 * `aps.badge` is the app icon's number and only iOS uses it: the unread of every conversation that
 * is not muted, not the main Bot's chat and not a visit the account hosts. The alert push that
 * carries a message has the same `aps.badge`. Android counts its own notifications.
 */
export interface ConversationReadPush {
	type: typeof CONVERSATION_READ_PUSH_TYPE;
	conversationId: string;
}

export const CONVERSATION_READ_PUSH_TYPE = "read";

/** The longest body a notification carries; the client truncates what it displays to this. */
export const NOTIFICATION_BODY_MAX = 120;

/**
 * How much of a message a notification may show. With `full` the push reads like the
 * message. `hidden` says only that something arrived, for an account that shares a lock screen.
 * This is the account's setting; iOS and Android have their own per-app preview switches on top.
 */
export type NotificationContent = "full" | "hidden";

/** `GET`/`PATCH /v1/me/notifications`. */
export interface NotificationPreferences {
	/** False when the default shows a preview inside the app only. */
	configured?: boolean;
	content: NotificationContent;
	version: number;
}

export interface UpdateNotificationPreferencesRequest {
	configured?: false;
	content: NotificationContent;
	version: number;
}
