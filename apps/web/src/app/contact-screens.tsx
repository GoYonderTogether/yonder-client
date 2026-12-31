import type { Conversation, Member } from "@yonder/protocol";

import { PageFrame } from "@yonder/ui-shell";
import { useTranslation } from "react-i18next";
import { ContactProfile, ContactsBody, ContactsPagePlaceholder } from "../pages/contacts-list.tsx";
import { FriendRequestDetail, FriendRequestsPage } from "../pages/friend-requests.tsx";
import { directConversationFor } from "./contact-conversation.ts";
import { PEOPLE_CONTACTS_PATH, peopleChatPath } from "./conversation-path.ts";
import { peopleActionPath } from "./people-action.ts";
import type { usePageNavigation } from "./use-page-navigation.ts";

const requestsPath = `${PEOPLE_CONTACTS_PATH}/requests`;
const requestPath = (id: string) => `${requestsPath}/${encodeURIComponent(id)}`;
const profilePath = (handle: string) => `${PEOPLE_CONTACTS_PATH}/profile/${encodeURIComponent(handle)}`;

export function useContactScreens(
	detail: readonly string[] | undefined,
	chat: Conversation | undefined,
	contacts: readonly Member[] | undefined,
	items: readonly Conversation[] | undefined,
	navigation: ReturnType<typeof usePageNavigation>,
) {
	const { t } = useTranslation();
	const handle = detail?.[1] === "profile" ? (detail[2] ?? null) : null;
	const requestsOpen = detail?.[1] === "requests";
	const requestId = requestsOpen ? detail[2] : undefined;
	// Replacing a sibling keeps one Back step to the original list, even after many switches.
	const openDetail = (target: string) => {
		if (navigation.current() === target) return;
		if (detail?.[1]) navigation.replace(target);
		else navigation.open(target);
	};
	const peer =
		chat?.kind === "direct"
			? contacts?.find((member) => chat.members.some((m) => m.memberId === member.id))
			: undefined;
	const openMemberCard = (id: string) => navigation.open(`/@${encodeURIComponent(id)}`);
	const onAddContact = () => {
		const path = peopleActionPath(true, "addContact");
		if (navigation.current() !== path) navigation.open(path);
	};
	const openChat = (id: string) => openDetail(peopleChatPath(id, true));
	return {
		list: (
			<ContactsBody
				onAddContact={onAddContact}
				onOpen={(next) => {
					const direct = directConversationFor(next, contacts, items);
					if (direct) openChat(direct.id);
					else openDetail(profilePath(next));
				}}
				onOpenGroup={openChat}
				onOpenRequests={() => openDetail(requestsPath)}
				requestsOpen={requestsOpen}
				selectedHandle={handle ?? peer?.handle ?? null}
				selectedGroupId={chat?.kind === "group" ? chat.id : null}
			/>
		),
		content: handle ? (
			<ContactProfile
				handle={handle}
				onOpenConversation={openChat}
				onOpenOwner={openMemberCard}
				onOpenBot={openMemberCard}
				onOpenPrivacy={() => navigation.open("/me/privacy")}
				onHome={() => navigation.back(PEOPLE_CONTACTS_PATH)}
			/>
		) : requestId ? (
			<PageFrame title={t("friendRequests.title")}>
				<FriendRequestDetail key={requestId} id={requestId} onOpenChat={(id) => navigation.open(peopleChatPath(id))} />
			</PageFrame>
		) : requestsOpen ? (
			<FriendRequestsPage onSelect={(id) => navigation.open(requestPath(id))} />
		) : contacts ? (
			<ContactsPagePlaceholder
				hasFriends={contacts.some((member) => member.kind === "person")}
				onAddContact={onAddContact}
			/>
		) : null,
	};
}
