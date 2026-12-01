import type { Conversation, Member } from "@yonder/protocol";
import { keys, useDataQueryClient } from "@yonder/ui-data";
import { PageFrame } from "@yonder/ui-shell";
import { useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { ContactProfile, ContactsPageList, ContactsPagePlaceholder } from "../pages/contacts-list.tsx";
import { FriendRequestDetail, FriendRequestsOverview } from "../pages/friend-requests.tsx";
import { directConversationFor } from "./contact-conversation.ts";
import type { usePageNavigation } from "./use-page-navigation.ts";

const requestPath = "/contacts/requests/";
const profilePath = (handle: string) => `/contacts/profile/${encodeURIComponent(handle)}`;

export function useContactScreens(
	handle: string | null,
	requestId: string | null,
	contacts: Member[] | undefined,
	navigation: ReturnType<typeof usePageNavigation>,
) {
	const [showRequests, setShowRequests] = useState(false);
	const { state } = useLocation();
	const navigate = useNavigate();
	const queryClient = useDataQueryClient();
	const requestsOpen = Boolean(requestId) || (!handle && showRequests);
	const closeProfile = () => {
		if (navigation.currentState()?.tabLocation === "/contacts") navigate(-1);
		else navigation.back("/contacts");
	};
	const closeRequest = (show: boolean) => {
		setShowRequests(show);
		navigation.back("/contacts");
	};
	const openMemberCard = (id: string) => navigation.open(`/@${encodeURIComponent(id)}`);
	const openChat = (id: string) => navigation.open(`/messages/${encodeURIComponent(id)}`);
	return {
		list: (
			<ContactsPageList
				onOpen={(next) => {
					const target = profilePath(next);
					if (handle) navigate(target, { replace: true, state });
					else navigation.open(target);
				}}
				onOpenGroup={openChat}
				onSelectRequest={(id) => {
					if (id === requestId) return;
					const target = `${requestPath}${encodeURIComponent(id)}`;
					if (requestId) navigate(target, { replace: true, state });
					else navigation.open(target);
				}}
				selectedRequest={requestId}
				showRequests={requestsOpen}
				onChange={(requests) => {
					setShowRequests(requests);
					if (requests && handle) closeProfile();
					if (!requests && requestId) closeRequest(false);
				}}
			/>
		),
		content: handle ? (
			<ContactProfile
				handle={handle}
				onOpenConversation={(id) => {
					const cached = queryClient.getQueryData<{ items: Conversation[] }>(keys.conversations.list());
					// Creating a friend's chat updates this cache before the card's callback runs.
					if (directConversationFor(handle, contacts, cached?.items)?.id === id) return;
					openChat(id);
				}}
				onOpenOwner={openMemberCard}
				onOpenBot={openMemberCard}
				onOpenPrivacy={() => navigation.open("/me/privacy")}
				onHome={closeProfile}
			/>
		) : requestsOpen ? (
			<PageFrame>
				<div className="flex flex-1 items-center justify-center">
					{requestId ? (
						<FriendRequestDetail key={requestId} id={requestId} onOpenChat={openChat} />
					) : (
						<FriendRequestsOverview />
					)}
				</div>
			</PageFrame>
		) : contacts?.some((member) => member.kind === "person" || member.kind === "bot") ? (
			<ContactsPagePlaceholder />
		) : null,
		onBack: requestId ? () => closeRequest(true) : handle ? closeProfile : undefined,
	};
}
