import type { Conversation } from "@yonder/protocol";
import { ListGroup, ListSwitch } from "@yonder/ui-components";
import { useSetConversationMuted } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";

export function ConversationNotificationSettings({
	conversation,
	compact,
}: {
	conversation: Conversation;
	compact?: boolean;
}) {
	if (
		conversation.isPrimary ||
		conversation.visit ||
		(conversation.kind === "direct" && conversation.members.some((member) => member.kind === "bot"))
	) {
		return null;
	}
	return <MuteSwitch id={conversation.id} muted={Boolean(conversation.muted)} compact={compact} />;
}

function MuteSwitch({ id, muted, compact }: { id: string; muted: boolean; compact?: boolean | undefined }) {
	const { t } = useTranslation();
	const setMuted = useSetConversationMuted(id);
	const checked = setMuted.isPending ? (setMuted.variables ?? muted) : muted;
	return (
		<ListGroup appearance={compact ? "plain" : "card"} title={compact ? undefined : t("messages.notificationsSection")}>
			<ListSwitch
				title={t("messages.muted")}
				checked={checked}
				busy={setMuted.isPending}
				onChange={(value) => setMuted.mutate(value)}
				error={setMuted.isError ? t("messages.muteFailed") : undefined}
			/>
		</ListGroup>
	);
}
