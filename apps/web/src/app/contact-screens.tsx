import type { Conversation, Member } from "@yonder/protocol";

import { PageFrame } from "@yonder/ui-shell";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { ContactProfile, ContactsBody, ContactsPagePlaceholder } from "../pages/contacts-list.tsx";
import { FriendRequestDetail, FriendRequestsPage } from "../pages/friend-requests.tsx";
import { directConversationFor } from "./contact-conversation.ts";
import { isPeopleConversation, PEOPLE_CONTACTS_PATH, peopleChatPath } from "./conversation-path.ts";
import type { usePageNavigation } from "./use-page-navigation.ts";

const requestsPath = `${PEOPLE_CONTACTS_PATH}/requests`;
const requestPath = (id: string) => `${requestsPath}/${encodeURIComponent(id)}`;
const profilePath = (handle: string) => `${PEOPLE_CONTACTS_PATH}/profile/${encodeURIComponent(handle)}`;

export function useContactScreens(
	handle: string | null,
	requestId: string | null,
	requestsOpen: boolean,
	contacts: readonly Member[] | undefined,
	items: readonly Conversation[] | undefined,
	navigation: ReturnType<typeof usePageNavigation>,
) {
	const { t } = useTranslation();
	const { state } = useLocation();
	const navigate = useNavigate();

	const closeProfile = () => {
		if (navigation.currentState()?.tabLocation === PEOPLE_CONTACTS_PATH) navigate(-1);
		else navigation.back(PEOPLE_CONTACTS_PATH);
	};
	const openMemberCard = (id: string) => navigation.open(`/@${encodeURIComponent(id)}`);
	const openChat = (id: string) => navigation.open(peopleChatPath(id));
	return {
		list: (
			<ContactsBody
				onOpen={(next) => {
					const direct = directConversationFor(next, contacts, items);
					if (direct && isPeopleConversation(direct)) return openChat(direct.id);
					const target = profilePath(next);
					if (handle) navigate(target, { replace: true, state });
					else navigation.open(target);
				}}
				onOpenGroup={openChat}
				onOpenRequests={() => {
					if (requestsOpen && !requestId) return;
					if (handle || requestId) navigate(requestsPath, { replace: true, state });
					else navigation.open(requestsPath);
				}}
				requestsOpen={requestsOpen}
			/>
		),
		content: handle ? (
			<ContactProfile
				handle={handle}
				onOpenConversation={openChat}
				onOpenOwner={openMemberCard}
				onOpenBot={openMemberCard}
				onOpenPrivacy={() => navigation.open("/me/privacy")}
				onHome={closeProfile}
			/>
		) : requestId ? (
			<PageFrame title={t("friendRequests.title")}>
				<FriendRequestDetail key={requestId} id={requestId} onOpenChat={openChat} />
			</PageFrame>
		) : requestsOpen ? (
			<FriendRequestsPage onSelect={(id) => navigation.open(requestPath(id))} />
		) : contacts?.some((member) => member.kind === "person") ? (
			<ContactsPagePlaceholder />
		) : null,
		onBack: requestId
			? () => navigation.back(requestsPath)
			: requestsOpen
				? () => navigation.back(PEOPLE_CONTACTS_PATH)
				: handle
					? closeProfile
					: undefined,
	};
}
