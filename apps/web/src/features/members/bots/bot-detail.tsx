import type { Conversation, Member, Schedule } from "@yonder/protocol";
import { Avatar, ListGroup, ListRow } from "@yonder/ui-components";
import { useConversations, useDeleteBot, useSchedules } from "@yonder/ui-data";
import { ChevronDown } from "lucide-react";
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
	onModel,
	onChannels,
	onDeleted,
	onSoul,
	advanced = false,
	children,
}: {
	bot: Member;
	showHandle?: boolean;
	onEdit?: (() => void) | undefined;
	onModel: () => void;
	onChannels: () => void;
	onDeleted: (conversationId: string | undefined) => void;
	onSoul: () => void;
	advanced?: boolean;
	children?: ReactNode;
}) {
	const { t } = useTranslation();
	const [showMore, setExpanded] = useState(false);
	const expanded = advanced || showMore;
	return (
		<div className="flex flex-col gap-[var(--spacing-3)]">
			{onEdit && (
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
			)}
			<ListGroup>
				<ListRow title={t("botStatus.soul")} chevron onClick={onSoul} />
				{!advanced && (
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
				)}
				{expanded && (
					<>
						<ListRow title={t("models.botModelTitle")} chevron onClick={onModel} />
						<ListRow title={t("bots.channels")} chevron onClick={onChannels} />
					</>
				)}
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
