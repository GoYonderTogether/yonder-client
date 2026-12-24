import type { MessageNotification } from "@yonder/protocol";

type SenderProfile = { avatarUrl: string | null; avatarColor?: string | null };
export type ProfileLookup = (senderId: string, conversationId?: string) => SenderProfile | undefined;

/** Build system notification display fields. Hidden mode keeps sender identity and hides only body. */
export function previewFor(
	notice: MessageNotification,
	lookup: ProfileLookup | undefined,
	fallback: string,
	taskLabel: string,
) {
	const hidden = notice.preview === "hidden";
	const task = Boolean(notice.taskTitle || notice.itemId || notice.kind === "item_ended");
	const subject = task ? notice.taskTitle?.trim() || taskLabel : notice.conversationTitle?.trim();
	const name = notice.senderName;
	const detail = subject && subject !== name ? subject : undefined;
	const body = hidden && notice.senderKind !== "system" ? fallback : notice.body.trim() || fallback;
	const icon = task && detail ? notice.taskIconId : undefined;
	const symbol = icon && notice.taskSymbol ? `${notice.taskSymbol} ` : "";
	const portrait = notice.senderKind !== "system";
	const profile =
		portrait && notice.senderId && !notice.senderAvatarUrl
			? lookup?.(notice.senderId, notice.conversationId)
			: undefined;
	return {
		name,
		kind: notice.senderKind,
		avatarUrl: portrait ? notice.senderAvatarUrl || profile?.avatarUrl || undefined : undefined,
		color: profile?.avatarColor,
		icon,
		detail,
		title: detail ? `${name} · ${symbol}${detail}` : name,
		body,
	};
}
