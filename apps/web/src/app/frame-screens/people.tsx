import { usePerson } from "@yonder/ui-data";
import { useEffect, useRef } from "react";
import { isDesktopExperience } from "../../lib/platform.ts";
import type { EntryDrop } from "../../pages/conversation-list-actions.tsx";
import { NotFoundPage } from "../../pages/not-found-page.tsx";
import { PeopleActions } from "../../pages/people/people-actions.tsx";
import { PeopleConversation } from "../../pages/people/people-conversation.tsx";
import { PeopleList } from "../../pages/people/people-list.tsx";
import { isPeopleConversation, PEOPLE_CONTACTS_PATH, PEOPLE_PATH, peopleChatPath } from "../conversation-path.ts";
import { peopleActionPath } from "../people-action.ts";
import type { FrameScreenContext, FrameScreens } from "./context.ts";

/** 「人」: chats and contacts as two segments of one list. */
export function peopleScreens(ctx: FrameScreenContext): FrameScreens {
	const { opened, conversation, contactScreens, navigation } = ctx;
	const contactsSegment = opened === "contacts";
	const contacts = contactsSegment ? (contactScreens ?? null) : null;
	const list = <PeopleSidebar ctx={ctx} />;
	if (ctx.selection === "add" || ctx.selection === "group") {
		return { list, content: <PeopleActions navigation={navigation} /> };
	}
	const page = {
		disconnected: ctx.disconnected,
		contacts: ctx.contacts,
		readActive: !ctx.meOpen && !ctx.sideCover && !ctx.preset.drawerOpen,
		onOpenMeeting: (id: string) => navigation.open(`/tasks/${encodeURIComponent(id)}`),
		onOpenMember: ctx.onOpenMember,
		botSettings: ctx.botSettings,
		onMention: ctx.onMention,
	};
	if (contacts && ctx.selection !== "chat") {
		return { list, content: ctx.sideExpanded && ctx.selection === null ? null : contacts.content };
	}
	if (ctx.selection && ctx.conversationsLoaded && !conversation) return { list, content: <NotFoundPage /> };
	return {
		list,
		content: (
			<PeopleConversation
				key={conversation?.id}
				conversationId={conversation?.id ?? null}
				{...page}
				onContacts={() => navigation.replace(PEOPLE_CONTACTS_PATH)}
				onCreateHumanGroup={() => navigation.open(peopleActionPath(contactsSegment, "createGroup"))}
				onOpenGroup={() => {
					if (conversation?.kind === "group") ctx.layers.open({ kind: "group", conversationId: conversation.id });
				}}
				onSwitch={(id) => navigation.replace(peopleChatPath(id, contactsSegment))}
				onAddContact={() => navigation.open(peopleActionPath(contactsSegment, "addContact"))}
				onAddFriend={(handle) => navigation.open(`/@${encodeURIComponent(handle)}`)}
			/>
		),
	};
}

function PeopleSidebar({ ctx }: { ctx: FrameScreenContext }) {
	const { navigation, chat, selection } = ctx;
	const contactsSegment = ctx.opened === "contacts";
	const contacts = contactsSegment ? ctx.contactScreens : null;
	const viewerId = usePerson()?.id;
	const dropped = useRef<EntryDrop | undefined>(undefined);
	// Navigation and the destination's cached draft finish separately. Never write into the previous editor.
	useEffect(() => {
		const pending = dropped.current;
		if (!pending) return;
		const { target, draft } = chat;
		if (
			navigation.current() !== peopleChatPath(pending.conversationId) ||
			selection !== pending.conversationId ||
			target?.id !== pending.conversationId ||
			target.closedReason ||
			!isPeopleConversation(target) ||
			!target.members.some((m) => m.memberId === viewerId)
		) {
			dropped.current = undefined;
			return;
		}
		if (!draft.loaded) return;
		dropped.current = undefined;
		if (!chat.blocked) draft.addFiles(pending.files);
	}, [chat, navigation, selection, viewerId]);
	return (
		<PeopleList
			segment={contactsSegment ? "contacts" : "chats"}
			onSegmentChange={(segment) => navigation.replace(segment === "contacts" ? PEOPLE_CONTACTS_PATH : PEOPLE_PATH)}
			current={contactsSegment ? null : ctx.selection}
			acceptImageDrop={isDesktopExperience()}
			onOpen={(id, drop) => {
				if (drop && selection === id && chat.target?.id === id && chat.draft.loaded) {
					if (!chat.blocked) chat.draft.addFiles(drop.files);
					return;
				}
				dropped.current = drop;
				ctx.tabs.go(peopleChatPath(id));
			}}
			onAction={(action) => {
				const path = peopleActionPath(contactsSegment, action);
				if (path !== navigation.current()) navigation.open(path);
			}}
			contacts={contacts?.list}
		/>
	);
}
