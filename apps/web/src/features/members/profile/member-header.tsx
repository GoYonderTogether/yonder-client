import type { MemberCard } from "@yonder/protocol";
import { Avatar, cn } from "@yonder/ui-components";
import { useTranslation } from "react-i18next";
import { BotName } from "../bots/bot-name.tsx";

export interface MemberHeaderProps {
	/** Public profile information for a person or Bot. */
	card: MemberCard;
	memberId?: string | undefined;
	/** `onOpenOwner` makes the owner line tappable; without it the line is plain text. */
	onOpenOwner?: ((handle: string) => void) | undefined;
}

/**
 * Who this is: avatar, name and, when there is one, the bio (17 第一节). Read only —
 * every action on a profile is the one button below it, so nothing here is a control except the
 * owner line of a Bot, which opens the person behind it.
 */
export function MemberHeader({ card, memberId, onOpenOwner }: MemberHeaderProps) {
	const { t } = useTranslation();
	const owner = card.owner;
	return (
		<div className="flex flex-col items-center gap-[var(--spacing-3)] px-[var(--spacing-5)] pt-[var(--spacing-6)] pb-[var(--spacing-4)]">
			<Avatar
				memberId={memberId}
				name={card.displayName}
				src={card.avatarUrl}
				color={card.avatarColor}
				kind={card.kind}
				size={80}
			/>
			<div className="flex min-w-0 flex-col items-center gap-[var(--spacing-1)]">
				<h1
					className={cn(
						"max-w-full text-h2 text-[var(--color-text-primary)]",
						card.kind === "bot" ? "text-center wrap-anywhere" : "truncate",
					)}
				>
					{card.kind === "bot" ? <BotName name={card.displayName} /> : card.displayName}
				</h1>
				{owner ? (
					onOpenOwner ? (
						<button
							type="button"
							onClick={() => onOpenOwner(owner.handle)}
							className="-mx-[var(--spacing-2)] rounded-[var(--radius-control-sm)] px-[var(--spacing-2)] py-[var(--spacing-1)] text-caption text-[var(--color-accent-text)] hover:underline"
						>
							{t("members.botOf", { name: owner.displayName })}
						</button>
					) : (
						<p className="text-caption text-[var(--color-text-secondary)]">
							{t("members.botOf", { name: owner.displayName })}
						</p>
					)
				) : null}
				{card.bio ? (
					<p className="mt-[var(--spacing-2)] max-w-full whitespace-pre-wrap text-body text-[var(--color-text-secondary)]">
						{card.bio}
					</p>
				) : null}
			</div>
		</div>
	);
}
