import { ConversationList, EmptyState } from "@yonder/ui-components";
import { ListFrame, useShellChrome } from "@yonder/ui-shell";
import { useTranslation } from "react-i18next";
import { useConversationGroups } from "../../app/use-conversation-groups.ts";
import { useConversationEntries } from "../conversation-list-actions.tsx";

/** Strangers talking to the owner's Bots (`/ai/visits`): the page the Bot switcher's 「来访」 row opens. */
export function VisitsList({ current, onOpen }: { current: string | null; onOpen: (id: string) => void }) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const { items, visits, ctx } = useConversationGroups();
	const { entry, notices, dialog } = useConversationEntries({
		current,
		contacts: ctx.contacts,
		onOpen: (conversation) => onOpen(conversation.id),
	});
	return (
		<ListFrame title={t("visits.incoming")} fullWidthOnPhone>
			{notices}
			<ConversationList label={t("visits.incoming")} fullWidth={mode === "mobile"}>
				{visits.map((visit) => entry(visit))}
				{items && visits.length === 0 ? (
					<EmptyState as="li" variant="inline" title={t("visits.incomingEmpty")} />
				) : null}
			</ConversationList>
			{dialog}
		</ListFrame>
	);
}
