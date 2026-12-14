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
	const profile = visible && source.senderId ? lookup?.(source.senderId, notice.conversationId) : undefined;
	const avatarUrl = visible ? source.senderAvatarUrl || profile?.avatarUrl || undefined : undefined;
	const task = visible && (source.taskTitle || notice.itemId || notice.kind === "item_ended");
	const subject = task ? source.taskTitle?.trim() || taskLabel : visible ? source.conversationTitle?.trim() : undefined;
	const hidden = !inside && notice.preview === "hidden";
	const name = hidden ? "Yonder" : source.senderName;
	const detail = subject && subject !== name ? subject : undefined;
	const body = hidden && source.senderKind !== "system" ? fallback : source.body.trim() || fallback;
	const symbol = task && notice.taskSymbol ? `${notice.taskSymbol} ` : "";
	return {
		name,
		kind: visible ? source.senderKind : ("system" as const),
		avatarUrl,
		color: profile?.avatarColor,
		detail,
		task: Boolean(task),
		icon: task ? source.taskIconId : undefined,
		title: detail ? `${name} · ${symbol}${detail}` : name,
		body,
	};
}

export function NotificationPreview({ preview }: { preview: ReturnType<typeof previewFor> }) {
	const { kind, avatarUrl, name, color, detail, icon, body, task } = preview;
	return (
		<>
			{kind === "system" ? (
				<img src="/icon-192.png" alt="" className="size-10 shrink-0 rounded-[var(--radius-control)]" />
			) : (
				<Avatar name={name} kind={kind} src={avatarUrl} color={color} size={40} />
			)}
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="flex min-w-0 items-center gap-[var(--spacing-1)]">
					<strong className="truncate font-semibold">{name}</strong>
					{detail && (
						<span className="notification-topic">
							{icon ? <TaskIcon title={detail} iconId={icon} /> : <span aria-hidden="true">·</span>}
							<span className="truncate">{detail}</span>
						</span>
					)}
				</span>
				<span
					className={`${task ? "line-clamp-2" : "truncate"} break-words text-caption text-[var(--color-text-secondary)]`}
				>
					{body}
				</span>
			</span>
		</>
	);
}
