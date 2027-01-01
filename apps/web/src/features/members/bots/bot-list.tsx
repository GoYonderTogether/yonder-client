import type { Member } from "@yonder/protocol";
import { Avatar, Button, EmptyState, ListGroup, ListRow } from "@yonder/ui-components";
import { ownedBots, useContacts, usePerson } from "@yonder/ui-data";
import type { ComponentProps, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BotName } from "./bot-name.tsx";

export interface BotListProps {
	/** Tapping a row opens that Bot's detail. */
	onOpen: (botId: string) => void;
	main?: Member | undefined;
	current?: string | undefined;
	trailing?: (bot: Member) => ReactNode;
}

/** Picking a chat and managing an assistant use the same private identity. */
export function BotListRow({
	bot,
	...props
}: { bot: Member } & Omit<ComponentProps<typeof ListRow>, "title" | "leading">) {
	return (
		<ListRow
			leading={<Avatar name={bot.displayName} src={bot.avatarUrl} size={40} kind="bot" color={bot.avatarColor} />}
			title={<BotName compact="list" name={bot.displayName} ownedBot={bot} />}
			wrapTitle
			chevron
			{...props}
		/>
	);
}

/**
 * 「我 › Bot」: one row per Bot this account owns, the default Bot first (15 第二节第 3 条,
 * 17 3.5). Only owned Bots — another person's Bot is not managed here.
 */
export function BotList({ onOpen, trailing, main, current }: BotListProps) {
	const { t } = useTranslation();
	const person = usePerson();
	const contacts = useContacts();
	const bots = ownedBots(contacts.data?.items, person?.id);

	if (main && !bots.some((bot) => bot.id === main.id)) bots.unshift(main);
	if (contacts.isError && !contacts.data)
		return (
			<div className="flex items-center gap-[var(--spacing-3)]">
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{t("bots.loadFailed")}
				</p>
				<Button variant="link" size="sm" onClick={() => void contacts.refetch()}>
					{t("app.retry")}
				</Button>
			</div>
		);

	if (contacts.isLoading)
		return (
			<p role="status" className="text-caption text-[var(--color-text-secondary)]">
				{t("app.loading")}
			</p>
		);

	if (bots.length === 0) return <EmptyState variant="inline" title={t("bots.empty")} />;

	const row = (bot: Member) => (
		<BotListRow
			key={bot.id}
			bot={bot}
			trailing={trailing?.(bot)}
			selected={current === bot.id}
			onClick={() => onOpen(bot.id)}
		/>
	);
	if (!bots[0]?.isDefault || bots.length === 1) return <ListGroup>{bots.map(row)}</ListGroup>;
	return (
		<div className="flex flex-col gap-[var(--spacing-2)]">
			<ListGroup title={t("bots.mainLabel")}>{row(bots[0])}</ListGroup>
			<ListGroup title={t("bots.others")}>{bots.slice(1).map(row)}</ListGroup>
		</div>
	);
}
