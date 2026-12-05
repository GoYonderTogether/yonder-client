import { useBot, useContacts, useConversations, usePerson } from "@yonder/ui-data";
import { Navigate, Route, useLocation, useParams } from "react-router";
import { AI_PATH, conversationPath, PEOPLE_PATH } from "./conversation-path.ts";

/**
 * 「消息」 and 「联系人」 were split into the AI and People pages. Links, notifications and history
 * written before the split keep working: the old path redirects, keeping its query, hash and state.
 */
function Redirect({ to }: { to: string }) {
	const { search, hash, state } = useLocation();
	return <Navigate to={`${to}${search}${hash}`} state={state} replace />;
}

/** `/messages/:id` could be an own Bot's chat or a person's: that is only known once the list has loaded. */
function LegacyConversation() {
	const { conversationId = "" } = useParams();
	const { search, hash, state } = useLocation();
	const person = usePerson();
	const bot = useBot();
	const contacts = useContacts();
	const conversations = useConversations();
	if (conversations.isPending || contacts.isPending) return null;
	const conversation = conversations.data?.items.find((item) => item.id === conversationId);
	const to = conversation
		? conversationPath(conversation, { personId: person?.id, bot, contacts: contacts.data?.items })
		: PEOPLE_PATH;
	return <Navigate to={`${to}${search}${hash}`} state={state} replace />;
}

export function legacyRedirectRoutes() {
	return [
		<Route key="messages" path="/messages" element={<Redirect to={PEOPLE_PATH} />} />,
		<Route key="messages-main" path="/messages/main" element={<Redirect to={AI_PATH} />} />,
		<Route key="visits" path="/messages/bot-visits" element={<Redirect to={`${AI_PATH}/visits`} />} />,
		<Route key="visit" path="/messages/bot-visits/:id" element={<LegacyVisit />} />,
		<Route key="messages-chat" path="/messages/:conversationId" element={<LegacyConversation />} />,
		<Route key="contacts" path="/contacts" element={<Redirect to={`${PEOPLE_PATH}/contacts`} />} />,
		<Route key="profile" path="/contacts/profile/:handle" element={<LegacyContact kind="profile" />} />,
		<Route key="request" path="/contacts/requests/:requestId" element={<LegacyContact kind="requests" />} />,
	];
}

function LegacyVisit() {
	const { id = "" } = useParams();
	return <Redirect to={`${AI_PATH}/visits/${encodeURIComponent(id)}`} />;
}

function LegacyContact({ kind }: { kind: "profile" | "requests" }) {
	const { handle = "", requestId = "" } = useParams();
	const id = kind === "profile" ? handle : requestId;
	return <Redirect to={`${PEOPLE_PATH}/contacts/${kind}/${encodeURIComponent(id)}`} />;
}
