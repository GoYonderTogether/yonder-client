import type { MessageNotification } from "@yonder/protocol";
import { Avatar } from "@yonder/ui-components";
import { TaskIcon } from "../pages/task-icon.tsx";

type SenderProfile = { avatarUrl: string | null; avatarColor?: string | null };
export type ProfileLookup = (senderId: string, conversationId?: string) => SenderProfile | undefined;

/** A foreground-only preview is never copied into a target, system alert or background callback. */
export function previewFor(
	notice: MessageNotification,
	foreground: boolean,
	lookup: ProfileLookup | undefined,
	fallback: string,
	taskLabel: string,
) {
	const inside = foreground ? notice.foregroundPreview : undefined;
	const source = inside ?? notice;
	const visible = Boolean(inside) || notice.preview === "full";
	const task = visible && (source.taskTitle || notice.itemId || notice.kind === "item_ended");
	const subject = task ? source.taskTitle?.trim() || taskLabel : visible ? source.conversationTitle?.trim() : undefined;
	const hidden = !inside && notice.preview === "hidden";
	const name = hidden ? "Yonder" : source.senderName;
	const detail = subject && subject !== name ? subject : undefined;
	const body = hidden && source.senderKind !== "system" ? fallback : source.body.trim() || fallback;
	const icon = task && detail ? source.taskIconId : undefined;
	const symbol = !foreground && icon && notice.taskSymbol ? `${notice.taskSymbol} ` : "";
	const portrait = visible && source.senderKind !== "system";
	const profile =
		portrait && source.senderId && !source.senderAvatarUrl
			? lookup?.(source.senderId, notice.conversationId)
			: undefined;
	return {
		name,
		kind: visible ? source.senderKind : ("system" as const),
		avatarUrl: portrait ? source.senderAvatarUrl || profile?.avatarUrl || undefined : undefined,
		color: profile?.avatarColor,
		icon,
		detail,
		title: detail ? `${name} · ${symbol}${detail}` : name,
		body,
	};
}

export function NotificationPreview({ preview }: { preview: ReturnType<typeof previewFor> }) {
	const { kind, avatarUrl, name, color, title, detail, icon, body } = preview;
	return (
		<>
			{kind === "system" ? (
				<img src="/icon-192.png" alt="" className="size-10 shrink-0 rounded-[var(--radius-control)]" />
			) : (
				<span className="notification-portrait relative size-10 shrink-0" aria-hidden="true">
					<Avatar name={name} kind={kind} src={avatarUrl} color={color} size={40} />
					<img className="notification-badge" src="/icon-192.png" alt="" />
				</span>
			)}
			<span className="flex min-w-0 flex-1 flex-col">
				<strong className="truncate font-semibold">
					{icon && detail ? (
						<>
							{name} <TaskIcon title={detail} iconId={icon} /> {detail}
						</>
					) : (
						title
					)}
				</strong>
				<span className="truncate text-caption text-[var(--color-text-secondary)]">{body}</span>
			</span>
		</>
	);
}
