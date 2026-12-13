import type { Conversation, Member, Schedule } from "@yonder/protocol";
import { Avatar, Button, ListGroup, ListRow } from "@yonder/ui-components";
import { useConversations, useDeleteBot, useSchedules } from "@yonder/ui-data";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "../group/confirm-dialog.tsx";
import { describeBotError } from "./bot-error.ts";
import { BotName } from "./bot-name.tsx";

/** The Bot's own private chat: a direct conversation whose members are the Bot and me. */
export function botConversation(botId: string, items: readonly Conversation[] | undefined): Conversation | undefined {
	return items?.find(
		(conversation) =>
			conversation.kind === "direct" && conversation.members.some((member) => member.memberId === botId),
	);
}

/**
 * How many plans go with the Bot (15 第三节第 3 条: the confirmation says the number). Plans are
 * counted where this client can see them — the Bot's own private chat — so a plan in a group is
 * not counted; `null` means the list has not loaded yet and the sentence then omits the number.
 */
export function plansInConversation(
	schedules: readonly Schedule[] | undefined,
	conversationId: string | undefined,
): number | null {
	if (!schedules || !conversationId) return null;
	return schedules.filter((plan) => plan.conversationId === conversationId).length;
}

/** One overview for a Bot in settings and in the conversation drawer. */
export function BotSettingsOverview({
	bot,
	showHandle,
	onEdit,
	onPersona,
	onModel,
	onChannels,
	onDeleted,
	onMemory,
	onSoul,
	onTellBot,
	children,
}: {
	bot: Member;
	showHandle?: boolean;
	onEdit: () => void;
	onPersona: () => void;
	onModel: () => void;
	onChannels: () => void;
	onDeleted: (conversationId: string | undefined) => void;
	onMemory: () => void;
	onSoul?: () => void;
	onTellBot?: (() => void) | undefined;
	children?: ReactNode;
}) {
	const { t } = useTranslation();
	const [expanded, setExpanded] = useState(false);
	return (
		<div className="flex flex-col gap-[var(--spacing-3)]">
			<ListGroup appearance="plain">
				<ListRow
					aria-label={t("bots.basicProfile")}
					leading={<Avatar name={bot.displayName} src={bot.avatarUrl} color={bot.avatarColor} kind="bot" size={48} />}
					title={<BotName name={bot.displayName} ownedBot={bot} compact="list" />}
					subtitle={showHandle ? `@${bot.handle}` : t("bots.basicProfile")}
					chevron
					onClick={onEdit}
				/>
			</ListGroup>
			{bot.isDefault && onTellBot ? (
				<Button
					variant="link"
					size="sm"
					onClick={onTellBot}
					className="min-h-[var(--hit-target)] self-start text-start"
				>
					{t("bots.tellMe")}
					<ArrowUpRight aria-hidden className="size-[var(--icon-sm)] shrink-0" />
				</Button>
			) : null}
			<ListGroup>
				{bot.isDefault ? <ListRow title={t("botStatus.whatBotKnows")} chevron onClick={onMemory} /> : null}
				<ListRow
					title={t("bots.moreSettings")}
					aria-expanded={expanded}
					onClick={() => setExpanded(!expanded)}
					trailing={
						<ChevronDown
							aria-hidden
							className={`size-[var(--icon-sm)] motion-safe:transition-transform duration-[var(--duration-fast)] ${expanded ? "rotate-180" : ""}`}
						/>
					}
				/>
				{expanded ? (
					<>
						{onSoul ? <ListRow title={t("botStatus.soul")} chevron onClick={onSoul} /> : null}
						<ListRow title={t("models.botModelTitle")} chevron onClick={onModel} />
						<ListRow
							title={t("members.social.personaTitle")}
							subtitle={t("bots.externalPersonaSummary")}
							chevron
							onClick={onPersona}
						/>
						<ListRow title={t("bots.channels")} chevron onClick={onChannels} />
					</>
				) : null}
			</ListGroup>
			{expanded ? (
				<>
					{children}
					<BotRemoval bot={bot} onDeleted={onDeleted} />
				</>
			) : null}
		</div>
	);
}

function BotRemoval({ bot, onDeleted }: { bot: Member; onDeleted: (chatId: string | undefined) => void }) {
	const { t } = useTranslation();
	const [confirming, setConfirming] = useState(false);
	if (bot.isDefault) return null;
	return (
		<>
			<ListGroup>
				<ListRow title={t("bots.deleteBot")} tone="danger" onClick={() => setConfirming(true)} />
			</ListGroup>
			{confirming ? <BotDelete bot={bot} onCancel={() => setConfirming(false)} onDeleted={onDeleted} /> : null}
		</>
	);
}

/**
 * The confirmation, mounted only after the user asks to delete: that is also when the plan list is
 * fetched, so opening a Bot's page costs no extra request.
 */
function BotDelete({
	bot,
	onCancel,
	onDeleted,
}: {
	bot: Member;
	onCancel: () => void;
	onDeleted: (conversationId: string | undefined) => void;
}) {
	const { t } = useTranslation();
	const remove = useDeleteBot();
	const conversations = useConversations();
	const schedules = useSchedules();
	const [error, setError] = useState<string | null>(null);
	const chat = botConversation(bot.id, conversations.data?.items);
	const count = plansInConversation(schedules.data?.items, chat?.id);
	const plans =
		count === null
			? t("bots.deletePlansUnknown")
			: count === 0
				? t("bots.deletePlansNone")
				: count === 1
					? t("bots.deletePlansOne")
					: t("bots.deletePlansOther", { count });

	return (
		<ConfirmDialog
			open
			title={t("bots.deleteTitle", { name: bot.displayName })}
			body={t("bots.deleteBody", { plans, history: t("bots.deleteHistory") })}
			confirmLabel={t("bots.confirmDelete")}
			busy={remove.isPending}
			error={error}
			onCancel={onCancel}
			onConfirm={() => {
				setError(null);
				remove.mutate(bot.id, {
					onSuccess: () => onDeleted(chat?.id),
					onError: (failure) => setError(describeBotError(failure, t, "bots.deleteFailed")),
				});
			}}
		/>
	);
}
