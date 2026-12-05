import { ConversationList, EmptyState } from "@yonder/ui-components";
import { useBot, useContacts, useConversations, usePerson } from "@yonder/ui-data";
import { ListFrame, useShellChrome } from "@yonder/ui-shell";
import { useTranslation } from "react-i18next";
import { useConversationEntries } from "../conversation-list-actions.tsx";
import { aiConversations } from "../people/people-model.ts";

/** Strangers talking to the owner's Bots (`/ai/visits`): the page the Bot switcher's 「来访」 row opens. */
export function VisitsList({ current, onOpen }: { current: string | null; onOpen: (id: string) => void }) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const person = usePerson();
	const bot = useBot();
	const contacts = useContacts();
	const conversations = useConversations();
	const { visits } = aiConversations(conversations.data?.items, {
		personId: person?.id,
		bot,
		contacts: contacts.data?.items,
	});
	const { entry, notices, dialog } = useConversationEntries({
		current,
		contacts: contacts.data?.items,
		onOpen: (conversation) => onOpen(conversation.id),
	});
	return (
		<ListFrame title={t("visits.incoming")} fullWidthOnPhone>
			{notices}
			<ConversationList label={t("visits.incoming")} fullWidth={mode === "mobile"}>
				{visits.map((visit) => entry(visit))}
				{conversations.data && visits.length === 0 ? (
					<EmptyState as="li" variant="inline" title={t("visits.incomingEmpty")} />
				) : null}
			</ConversationList>
			{dialog}
		</ListFrame>
	);
}
