import type { FriendRequest } from "@yonder/protocol";
import {
	Avatar,
	Button,
	ConversationList,
	ConversationRow,
	EmptyState,
	ListGroup,
	ListRow,
	LoadingRow,
} from "@yonder/ui-components";
import {
	ApiError,
	useContactActions,
	useContacts,
	useConversations,
	useFriendRequest,
	useFriendRequestActions,
	useFriendRequests,
	usePerson,
} from "@yonder/ui-data";
import { PageFrame } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { CircleAlert, UserPlus, UserRoundPlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isPeopleConversation, PEOPLE_ENABLED } from "../app/conversation-path.ts";
import { haptic } from "../lib/haptics.ts";
import { UnreadBadge } from "./unread-badge.tsx";

function requestPeer(request: FriendRequest, personId: string | undefined) {
	return request.recipient.id === personId ? request.sender : request.recipient;
}

/** Requests that wait on this person's answer; the ones they sent or already settled need nothing. */
export function pendingRequestCount(requests: readonly FriendRequest[] | undefined, personId: string | undefined) {
	return requests?.filter((request) => request.status === "pending" && request.recipient.id === personId).length ?? 0;
}

/** The first row of the contacts list: where friend requests live, with how many wait on an answer. */
export function NewFriendsRow({
	inline = false,
	selected,
	onOpen,
}: {
	inline?: boolean;
	selected: boolean;
	onOpen: () => void;
}) {
	const { t } = useTranslation();
	const personId = usePerson()?.id;
	const requests = useFriendRequests();
	const badge = <UnreadBadge count={pendingRequestCount(requests.data?.items, personId)} />;
	if (inline)
		return (
			<ul className="min-w-0">
				<ConversationRow
					leading={
						<span className="relative flex size-[var(--spacing-10)] items-center justify-center rounded-full bg-[var(--color-bg-subtle)]">
							<UserPlus size={ICON_SIZE.md} aria-hidden="true" />
							<span className="absolute end-0 top-0 translate-x-1/4 -translate-y-1/4">{badge}</span>
						</span>
					}
					title={t("friendRequests.newFriends")}
					wrapTitle
					selected={selected}
					onClick={onOpen}
				/>
			</ul>
		);
	return (
		<ListGroup>
			<ListRow
				leading={<UserPlus size={ICON_SIZE.md} aria-hidden="true" />}
				title={t("friendRequests.newFriends")}
				trailing={badge}
				selected={selected}
				onClick={onOpen}
			/>
		</ListGroup>
	);
}

/** The requests list as a page of its own: the detail pane on desktop, a pushed page on a phone. */
export function FriendRequestsPage({ onSelect }: { onSelect: (id: string) => void }) {
	const { t } = useTranslation();
	return (
		<PageFrame title={t("friendRequests.newFriends")} fullWidthOnPhone>
			<FriendRequestRows selected={null} onSelect={onSelect} showEmpty />
		</PageFrame>
	);
}

export function FriendRequestRows({
	selected,
	onSelect,
	showEmpty,
}: {
	selected: string | null;
	onSelect: (id: string) => void;
	showEmpty: boolean;
}) {
	const { t } = useTranslation();
	const personId = usePerson()?.id;
	const requests = useFriendRequests();
	const items = requests.data?.items ?? [];
	if (!items.length)
		return showEmpty ? (
			<div className="flex min-w-0 flex-1 items-center justify-center px-[var(--spacing-4)]">
				<FriendRequestsOverview />
			</div>
		) : null;
	return (
		<ConversationList fullWidth label={t("friendRequests.newFriends")}>
			{items
				.toSorted((a, b) => Number(a.status === "accepted") - Number(b.status === "accepted"))
				.map((request) => {
					const peer = requestPeer(request, personId);
					const status =
						request.status === "accepted" ? "accepted" : request.recipient.id === personId ? "needsAccept" : "waiting";
					return (
						<ConversationRow
							key={request.id}
							title={peer.displayName}
							leading={<Avatar name={peer.displayName} src={peer.avatarUrl} kind={peer.kind} size={40} />}
							meta={
								<span className="text-caption text-[var(--color-text-secondary)]">{t(`friendRequests.${status}`)}</span>
							}
							selected={selected === request.id}
							onClick={() => {
								if (selected !== request.id) haptic("selection");
								onSelect(request.id);
							}}
						/>
					);
				})}
		</ConversationList>
	);
}

export function FriendRequestsOverview() {
	const { t } = useTranslation();
	const requests = useFriendRequests();
	if (requests.isPending) return <RequestLoading />;
	if (requests.isError)
		return <RequestLoadError title={t("friendRequests.loadListFailed")} retry={() => void requests.refetch()} />;
	return (
		<EmptyState
			icon={<UserRoundPlus size={24} />}
			title={t(requests.data?.items.length ? "friendRequests.select" : "friendRequests.empty")}
		/>
	);
}

function RequestLoading() {
	const { t } = useTranslation();
	return <LoadingRow label={t("app.loading")} />;
}

function RequestLoadError({ title, retry }: { title: string; retry?: () => void }) {
	const { t } = useTranslation();
	return (
		<EmptyState
			icon={<CircleAlert size={24} />}
			title={title}
			action={
				retry ? (
					<Button variant="primary" onClick={retry}>
						{t("app.retry")}
					</Button>
				) : undefined
			}
		/>
	);
}

export function FriendRequestDetail({ id, onOpenChat }: { id: string; onOpenChat: (conversationId: string) => void }) {
	const { t } = useTranslation();
	const request = useFriendRequest(id);
	const personId = usePerson()?.id;
	const { accept } = useFriendRequestActions();
	if (request.isPending) return <RequestLoading />;
	if (request.error instanceof ApiError && request.error.status === 404)
		return <RequestLoadError title={t("friendRequests.unavailable")} />;
	if (request.isError || !request.data)
		return <RequestLoadError title={t("friendRequests.loadDetailFailed")} retry={() => void request.refetch()} />;

	const item = request.data.request;
	const peer = requestPeer(item, personId);
	const accepted = item.status === "accepted";
	const incoming = item.recipient.id === personId;
	return (
		<section className="flex w-full min-w-0 flex-col items-center gap-[var(--spacing-2)] px-[var(--spacing-4)] py-[var(--spacing-6)] text-center">
			<Avatar name={peer.displayName} src={peer.avatarUrl} kind={peer.kind} size={80} />
			<h2 className="max-w-full text-h2 font-semibold [overflow-wrap:anywhere]">{peer.displayName}</h2>
			{accepted ? (
				<AcceptedFriend peerId={peer.id} onOpenChat={onOpenChat} />
			) : (
				<>
					<RequestStatus>{t(incoming ? "friendRequests.incoming" : "friendRequests.outgoing")}</RequestStatus>
					{incoming ? (
						<>
							{PEOPLE_ENABLED && (
								<p className="text-caption text-[var(--color-text-secondary)]">{t("people.directRead")}</p>
							)}
							{accept.isError ? <RequestError>{t("friendRequests.acceptFailed")}</RequestError> : null}
							<Button
								variant="primary"
								className="mt-[var(--spacing-2)]"
								loading={accept.isPending}
								disabled={accept.isPending}
								onClick={() => {
									haptic("light");
									accept.mutate(id);
								}}
							>
								{t(
									accept.isPending
										? "friendRequests.accepting"
										: accept.isError
											? "app.retry"
											: "friendRequests.accept",
								)}
							</Button>
						</>
					) : null}
				</>
			)}
		</section>
	);
}

function RequestStatus({ children }: { children: string }) {
	return (
		<p className="text-caption text-[var(--color-text-secondary)]" role="status">
			{children}
		</p>
	);
}

function RequestError({ children }: { children: string }) {
	return (
		<p className="text-caption text-[var(--color-danger)]" role="alert">
			{children}
		</p>
	);
}

function AcceptedFriend({ peerId, onOpenChat }: { peerId: string; onOpenChat: (conversationId: string) => void }) {
	const { t } = useTranslation();
	const contacts = useContacts();
	const conversations = useConversations();
	const { addContact } = useContactActions();
	const contact = contacts.data?.items.find((item) => item.id === peerId);
	const conversation = conversations.data?.items.find(
		(item) =>
			item.kind === "direct" &&
			!item.visit &&
			(!PEOPLE_ENABLED || isPeopleConversation(item)) &&
			item.members.some((peer) => peer.memberId === peerId),
	);
	if (!contact && contacts.isFetching) return <RequestLoading />;
	if (!contact && contacts.isError)
		return (
			<>
				<RequestError>{t("friendRequests.openChatFailed")}</RequestError>
				<Button variant="primary" onClick={() => void contacts.refetch()}>
					{t("app.retry")}
				</Button>
			</>
		);
	if (!contact || conversation?.closedReason)
		return <RequestStatus>{t("friendRequests.chatUnavailable")}</RequestStatus>;
	return (
		<>
			<RequestStatus>{t("friendRequests.becameFriends")}</RequestStatus>
			{addContact.isError ? <RequestError>{t("friendRequests.openChatFailed")}</RequestError> : null}
			<Button
				variant="primary"
				className="mt-[var(--spacing-2)]"
				loading={addContact.isPending}
				disabled={addContact.isPending}
				onClick={() => {
					haptic("light");
					if (conversation) onOpenChat(conversation.id);
					else addContact.mutate(contact.id, { onSuccess: ({ conversation }) => onOpenChat(conversation.id) });
				}}
			>
				{t(addContact.isError ? "app.retry" : "friendRequests.goChat")}
			</Button>
		</>
	);
}
