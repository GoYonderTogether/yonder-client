import { ConversationPage } from "../../pages/messages-page.tsx";
import { PeopleConversation } from "../../pages/people/people-conversation.tsx";
import { PeopleList } from "../../pages/people/people-list.tsx";
import { PEOPLE_CONTACTS_PATH, PEOPLE_PATH } from "../conversation-path.ts";
import type { FrameScreenContext, FrameScreens } from "./context.ts";

/** 「人」: chats and contacts as two segments of one list; a person and their Bot share a conversation page. */
export function peopleScreens(ctx: FrameScreenContext): FrameScreens {
	const { opened, conversation, contactScreens, contactConversation, navigation } = ctx;
	const contactsSegment = opened === "contacts";
	const contacts = contactsSegment ? (contactScreens ?? null) : null;
	const list = (
		<PeopleList
			segment={contactsSegment ? "contacts" : "chats"}
			onSegmentChange={(segment) => navigation.replace(segment === "contacts" ? PEOPLE_CONTACTS_PATH : PEOPLE_PATH)}
			current={contactsSegment ? null : ctx.selection}
			acceptImageDrop={ctx.desktop && !ctx.meOpen}
			onOpen={(id, drop) => {
				if (drop) ctx.chat.queueImageDrop(drop);
				ctx.onOpenChat();
				ctx.tabs.go(`${PEOPLE_PATH}/${encodeURIComponent(id)}`);
			}}
			onOpenMeetings={ctx.onOpenMeetings}
			onCreated={(id) => ctx.tabs.go(`/messages/${encodeURIComponent(id)}`)}
			contacts={contacts?.list}
		/>
	);
	const page = {
		disconnected: ctx.disconnected,
		contacts: ctx.contacts,
		readActive: !ctx.meOpen && !ctx.sideCover && !ctx.preset.drawerOpen,
		onOpenMeeting: (id: string) => navigation.open(`/tasks/${encodeURIComponent(id)}`),
		onOpenMember: ctx.onOpenMember,
		botSettings: ctx.botSettings,
		onMention: ctx.onMention,
	};
	if (contacts) {
		if (contactConversation)
			return {
				list,
				content: <ConversationPage key={contactConversation.id} conversationId={contactConversation.id} {...page} />,
			};
		return { list, content: ctx.sideExpanded && ctx.selection === null ? null : contacts.content };
	}
	return {
		list,
		content: (
			<PeopleConversation
				key={`${conversation?.id ?? ""}:${ctx.chatOpen}`}
				conversationId={conversation?.id ?? null}
				{...page}
				onOpenGroup={() => {
					if (conversation?.kind === "group") ctx.layers.open({ kind: "group", conversationId: conversation.id });
				}}
				onSwitch={(id) => navigation.replace(`${PEOPLE_PATH}/${encodeURIComponent(id)}`)}
				onAddFriend={ctx.onOpenHandle}
			/>
		),
	};
}
