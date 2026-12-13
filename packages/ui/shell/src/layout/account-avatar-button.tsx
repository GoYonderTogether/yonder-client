import { IconButton } from "@yonder/ui-components";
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
		<IconButton
			data-account-avatar
			aria-label={label}
			aria-expanded={expanded}
			onClick={onOpen}
			className="rounded-full!"
		>
			{avatar}
		</IconButton>
	);
}
