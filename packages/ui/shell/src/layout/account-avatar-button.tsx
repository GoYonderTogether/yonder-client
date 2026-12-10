import type { ReactNode } from "react";

/** The phone's fallback top-left control: the account avatar opens 「我」. */
export function AccountAvatarButton({
	label,
	expanded,
	onOpen,
	avatar,
}: {
	label: string;
	expanded: boolean;
	onOpen: () => void;
	avatar: ReactNode;
}) {
	return (
		<button
			type="button"
			data-account-avatar
			aria-label={label}
			aria-expanded={expanded}
			onClick={onOpen}
			className="flex min-h-11 min-w-11 items-center gap-[var(--spacing-2)] rounded-[var(--radius-control-sm)] text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
		>
			<span className="shrink-0">{avatar}</span>
		</button>
	);
}
