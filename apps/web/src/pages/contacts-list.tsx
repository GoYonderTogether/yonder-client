import { Avatar, Button, ContactsGlyph, ConversationRow, EmptyState, LoadingRow } from "@yonder/ui-components";
import { useContacts, useConversations, usePerson } from "@yonder/ui-data";
import { PageFrame, useOptionalSidePanel, useShellChrome } from "@yonder/ui-shell";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ContactSection, GroupRows, splitContacts } from "./contacts-sections.tsx";
import { FriendRequestDetail, FriendRequestRows, NewFriendsRow } from "./friend-requests.tsx";
import { type MemberCardHandlers, MemberCardView } from "./member-card.tsx";

export interface ContactPosition {
	handle: string;
	scrollTop: number;
}

interface ContactsListProps {
	/** Opens the contact in the page's own content pane instead of the side panel. */
	inline?: boolean | undefined;
	onAddContact?: () => void;
	showEmpty?: boolean;
	selectedHandle?: string | null;
	selectedGroupId?: string | null;
	onOpen: (handle: string) => void;
	overlay?: { close: () => void; reopen: () => void; position: RefObject<ContactPosition | null> } | undefined;
	/** Opens a group chat's conversation; without it the group section is not shown. */
	onOpenGroup?: ((conversationId: string) => void) | undefined;
}

export function ContactsList({
	onOpen,
	overlay,
	onOpenGroup,
	onAddContact,
	inline = false,
	showEmpty = true,
	selectedHandle,
	selectedGroupId,
}: ContactsListProps) {
	const { t } = useTranslation();
	const contacts = useContacts();
	const conversations = useConversations();
	const personId = usePerson()?.id;
	const openMember = useOptionalSidePanel()?.openMember;
	const sections = splitContacts(contacts.data?.items, conversations.data?.items, personId);
	const groups = onOpenGroup ? sections.groups : [];
	const loading = contacts.isPending || (onOpenGroup && conversations.isPending);
	const failed = contacts.isError || (onOpenGroup && conversations.isError);
	/** The order the rows appear in the DOM, so a saved row maps to an index. Own Bots live on the AI page. */
	const people = contacts.data ? sections.friends : undefined;
	const rows = useRef<HTMLDivElement>(null);
	const position = overlay?.position;
	useLayoutEffect(() => {
		const saved = position?.current;
		const list = rows.current;
		const index = people?.findIndex(({ handle }) => handle === saved?.handle) ?? -1;
		const button = list?.querySelectorAll<HTMLButtonElement>("li > button").item(index);
		const scrollPanel = list?.closest<HTMLElement>("[data-overlay-body]");
		if (!position || !saved || !button || !scrollPanel) return;
		const frame = requestAnimationFrame(() => {
			position.current = null;
			scrollPanel.scrollTop = saved.scrollTop;
			button.focus({ preventScroll: true });
		});
		return () => cancelAnimationFrame(frame);
	}, [people, position]);
	return (
		<>
			{loading ? <LoadingRow label={t("app.loading")} /> : null}
			{failed ? (
				<Button
					variant="link"
					onClick={() => {
						if (contacts.isError) void contacts.refetch();
						if (onOpenGroup && conversations.isError) void conversations.refetch();
					}}
				>
					{t("app.retry")}
				</Button>
			) : null}
			<div ref={rows} className="flex min-w-0 flex-col gap-[var(--spacing-4)]">
				{sections.friends.length > 0 ? (
					<ContactSection title={t("chatActions.contactsFriends")}>
						{sections.friends.map((member) => (
							<ConversationRow
								key={member.id}
								selected={member.handle === selectedHandle}
								title={member.displayName}
								leading={
									<Avatar
										name={member.displayName}
										src={member.avatarUrl}
										color={member.avatarColor}
										kind={member.kind}
										size={40}
									/>
								}
								onClick={() => {
									if (!openMember || inline) return onOpen(member.handle);
									const scrollTop = rows.current?.closest<HTMLElement>("[data-overlay-body]")?.scrollTop ?? 0;
									openMember(
										member.handle,
										member.displayName,
										overlay &&
											(() => {
												overlay.position.current = { handle: member.handle, scrollTop };
												overlay.reopen();
											}),
									);
									overlay?.close();
								}}
							/>
						))}
					</ContactSection>
				) : null}
				{onOpenGroup ? (
					<GroupRows selectedGroupId={selectedGroupId} groups={groups} personId={personId} onOpen={onOpenGroup} />
				) : null}
				{showEmpty && !loading && !failed && people?.length === 0 && groups.length === 0 ? (
					<EmptyState
						variant={inline ? "page" : "inline"}
						icon={inline && <ContactsGlyph size={24} aria-hidden />}
						title={t("chatActions.contactsEmpty")}
						action={
							onAddContact && (
								<Button variant="primary" onClick={onAddContact}>
									{t("chatActions.addContact")}
								</Button>
							)
						}
					/>
				) : null}
			</div>
		</>
	);
}

/** The contacts segment of 「人」: 「新的朋友」 first, then friends and groups. */
export function ContactsBody({
	onOpen,
	onOpenGroup,
	onAddContact,
	onOpenRequests,
	requestsOpen,
	selectedHandle,
	selectedGroupId,
}: {
	onOpen: (handle: string) => void;
	onOpenGroup: (conversationId: string) => void;
	onAddContact: () => void;
	onOpenRequests: () => void;
	requestsOpen: boolean;
	selectedHandle: string | null;
	selectedGroupId: string | null;
}) {
	const { mode } = useShellChrome();
	return (
		<div className="flex min-w-0 flex-col gap-[var(--spacing-3)]">
			<NewFriendsRow inline selected={requestsOpen} onOpen={onOpenRequests} />
			<ContactsList
				inline
				showEmpty={mode !== "wide"}
				selectedHandle={selectedHandle}
				selectedGroupId={selectedGroupId}
				onAddContact={onAddContact}
				onOpen={onOpen}
				onOpenGroup={onOpenGroup}
			/>
		</div>
	);
}

export function ContactsDialogList({
	onOpen,
	overlay,
	onOpenGroup,
	selectedRequest,
	onSelectRequest,
	onOpenRequestChat,
}: ContactsListProps & {
	selectedRequest: string | null;
	onSelectRequest: (id: string) => void;
	onOpenRequestChat: (conversationId: string) => void;
}) {
	const { t } = useTranslation();
	const [showRequests, setShowRequests] = useState(false);
	if (selectedRequest) {
		return (
			<div className="flex min-h-full items-center justify-center">
				<FriendRequestDetail key={selectedRequest} id={selectedRequest} onOpenChat={onOpenRequestChat} />
			</div>
		);
	}
	return (
		<div className="px-[var(--spacing-4)] py-[var(--spacing-4)] pb-[calc(var(--spacing-4)+var(--safe-area-bottom,env(safe-area-inset-bottom)))]">
			{showRequests ? (
				<>
					<Button variant="link" onClick={() => setShowRequests(false)}>
						{t("app.back")}
					</Button>
					<FriendRequestRows selected={null} onSelect={onSelectRequest} showEmpty />
				</>
			) : (
				<div className="flex flex-col gap-[var(--spacing-6)]">
					<NewFriendsRow selected={false} onOpen={() => setShowRequests(true)} />
					<ContactsList onOpen={onOpen} overlay={overlay} onOpenGroup={onOpenGroup} />
				</div>
			)}
		</div>
	);
}

export function ContactsPagePlaceholder({
	hasFriends,
	onAddContact,
}: {
	hasFriends: boolean;
	onAddContact: () => void;
}) {
	const { t } = useTranslation();
	const conversations = useConversations();
	const personId = usePerson()?.id;
	const hasGroups = splitContacts(undefined, conversations.data?.items, personId).groups.length > 0;
	if (!hasFriends && !hasGroups && !conversations.isSuccess) return null;
	return (
		<PageFrame>
			<div className="flex flex-1 items-center justify-center">
				<EmptyState
					icon={<ContactsGlyph size={24} aria-hidden="true" />}
					title={t(
						hasFriends ? "chatActions.contactsSelect" : hasGroups ? "people.selectChat" : "chatActions.contactsEmpty",
					)}
					action={
						!hasFriends &&
						!hasGroups && (
							<Button variant="primary" onClick={onAddContact}>
								{t("chatActions.addContact")}
							</Button>
						)
					}
				/>
			</div>
		</PageFrame>
	);
}

export function ContactProfile({ handle, ...handlers }: { handle: string } & MemberCardHandlers) {
	return (
		<PageFrame>
			<MemberCardView key={handle} handle={handle} {...handlers} />
		</PageFrame>
	);
}
