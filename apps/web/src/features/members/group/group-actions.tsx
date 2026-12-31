import type { Conversation } from "@yonder/protocol";
import { ListGroup, ListRow } from "@yonder/ui-components";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Bot, LogOut, Trash2, UserPlus, UserRoundCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isPeopleConversation } from "../../../app/conversation-path.ts";

const ROW_ICON = { size: ICON_SIZE.sm, strokeWidth: ICON_STROKE.normal, "aria-hidden": true } as const;

/** Group-owner operations. Members add their own Bot alongside the member list instead. */
export function GroupActions({
	conversation,
	busy,
	onAddMembers,
	onTransfer,
	onBotSettings,
}: {
	conversation: Conversation;
	busy: boolean;
	onAddMembers: () => void;
	onTransfer: () => void;
	onBotSettings: () => void;
}) {
	const { t } = useTranslation();
	const canTransfer = conversation.members.some(
		(member) => member.kind === "person" && member.memberId !== conversation.ownerId,
	);
	return (
		<ListGroup title={t("members.group.manage")}>
			<ListRow
				leading={<UserPlus {...ROW_ICON} />}
				title={t("members.group.addMembers")}
				onClick={onAddMembers}
				disabled={busy}
			/>
			{canTransfer ? (
				<ListRow
					leading={<UserRoundCheck {...ROW_ICON} />}
					title={t("members.group.transfer")}
					onClick={onTransfer}
					disabled={busy}
				/>
			) : null}
			{!isPeopleConversation(conversation) && conversation.groupBotPayer !== undefined ? (
				<ListRow
					leading={<Bot {...ROW_ICON} />}
					title={t("members.group.botSettings")}
					chevron
					onClick={onBotSettings}
					disabled={busy}
				/>
			) : null}
		</ListGroup>
	);
}

export function GroupExit({ owner, busy, onClick }: { owner: boolean; busy: boolean; onClick: () => void }) {
	const { t } = useTranslation();
	const Icon = owner ? Trash2 : LogOut;
	return (
		<div className="mt-auto">
			<ListGroup>
				<ListRow
					leading={<Icon {...ROW_ICON} />}
					title={t(owner ? "members.group.dissolve" : "members.group.leave")}
					tone="danger"
					disabled={busy}
					onClick={onClick}
				/>
			</ListGroup>
		</div>
	);
}
