/** A top-bar title with a quiet second line, e.g. the Bot half of a person's chat. */
export function ConversationTitle({ title, caption }: { title: string; caption: string }) {
	return (
		<div className="flex min-w-0 flex-col leading-tight">
			<span className="truncate">{title}</span>
			<span className="truncate text-caption font-normal text-[var(--color-text-secondary)]">{caption}</span>
		</div>
	);
}
