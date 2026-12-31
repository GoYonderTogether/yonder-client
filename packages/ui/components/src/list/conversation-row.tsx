import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../cn.ts";
import { type RowAction, RowActionItem } from "./row-action-item.tsx";

/**
 * A row in a chat list, drawn the way Feishu and the WeChat desktop app draw theirs: rows lie flat
 * on the list column with no card or divider. Pinned rows are tinted, and selection takes precedence.
 * Settings lists keep the grouped-card look (`ListGroup`); this is for conversations.
 */
export interface ConversationRowProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title"> {
	/** The avatar. */
	leading: ReactNode;
	title: ReactNode;
	/** Keep fixed navigation labels readable. Chat titles stay on one line. */
	wrapTitle?: boolean;
	/** The last message, one line. Left empty until there is one. */
	preview?: ReactNode;
	/** Top right: the time of the last message. */
	meta?: ReactNode;
	/** Bottom right: an unread badge or a mute mark. */
	badge?: ReactNode;
	pinned?: boolean;
	selected?: boolean;
	swipeActions?: readonly RowAction[] | undefined;
	actions?: readonly RowAction[] | undefined;
}

export function ConversationRow({
	leading,
	title,
	wrapTitle = false,
	preview,
	meta,
	badge,
	pinned = false,
	selected = false,
	actions,
	swipeActions,
	className,
	type = "button",
	...rest
}: ConversationRowProps) {
	return (
		<RowActionItem actions={actions} swipeActions={swipeActions} className="rounded-[var(--radius-control)]">
			<button
				type={type}
				aria-current={selected ? "true" : undefined}
				className={cn(
					"flex w-full items-center gap-[var(--spacing-3)] rounded-[var(--radius-control)] px-[var(--spacing-3)] text-start",
					wrapTitle
						? "min-h-[var(--conversation-row-height)] py-[var(--spacing-1)]"
						: "h-[var(--conversation-row-height)]",
					"transition-colors duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
					!selected && pinned && "bg-[var(--color-bg-subtle)]",
					selected
						? "bg-[var(--color-bg-selected)]"
						: "hover:bg-[var(--color-bg-hover)] active:bg-[var(--color-bg-active)]",
					className,
				)}
				{...rest}
			>
				<span className="pointer-events-none flex shrink-0 select-none items-center [-webkit-touch-callout:none]">
					{leading}
				</span>
				<span className="flex min-w-0 flex-1 flex-col gap-[var(--spacing-hair)]">
					<span className="flex items-baseline gap-[var(--spacing-2)]">
						<span
							className={cn(
								"min-w-0 flex-1 text-body font-medium text-[var(--color-text-primary)]",
								wrapTitle ? "[overflow-wrap:anywhere]" : "truncate",
							)}
						>
							{title}
						</span>
						{meta ? (
							<span className="shrink-0 whitespace-nowrap text-micro tabular-nums text-[var(--color-text-tertiary)]">
								{meta}
							</span>
						) : null}
					</span>
					{preview || badge ? (
						<span className="flex items-center gap-[var(--spacing-2)]">
							<span className="min-w-0 flex-1 truncate text-caption text-[var(--color-text-secondary)]">{preview}</span>
							{badge ? (
								<span className="flex shrink-0 items-center text-[var(--color-text-tertiary)]">{badge}</span>
							) : null}
						</span>
					) : null}
				</span>
			</button>
		</RowActionItem>
	);
}

/** The list that holds conversation rows: no card, just a little inset from the column edges. */
export function ConversationList({
	children,
	label,
	fullWidth = false,
}: {
	children: ReactNode;
	label: string;
	fullWidth?: boolean;
}) {
	return (
		<ul
			aria-label={label}
			className={cn("flex flex-col gap-[var(--spacing-hair)]", !fullWidth && "px-[var(--spacing-2)]")}
		>
			{children}
		</ul>
	);
}
