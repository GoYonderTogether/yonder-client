import { useBot, useContacts, useConversations, usePerson } from "@yonder/ui-data";
import { Navigate, Route, useLocation, useParams } from "react-router";
import { AI_PATH, conversationPath } from "./conversation-path.ts";

/**
 * Retired social, people, contacts and legacy message paths redirect to the AI home while keeping
 * any query, hash and navigation state.
 */
function Redirect({ to }: { to: string }) {
	const { search, hash, state } = useLocation();
	return <Navigate to={`${to}${search}${hash}`} state={state} replace />;
}

/** `/messages/:id` lands on an own Bot's chat when found, otherwise falls back to `/ai`. */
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
		: AI_PATH;
	return <Navigate to={`${to}${search}${hash}`} state={state} replace />;
}

export function legacyRedirectRoutes() {
	return [
		<Route key="ideas" path="/ideas/*" element={<Redirect to={AI_PATH} />} />,
		<Route key="messages" path="/messages" element={<Redirect to={AI_PATH} />} />,
		<Route key="messages-main" path="/messages/main" element={<Redirect to={AI_PATH} />} />,
		<Route key="visits" path="/messages/bot-visits/*" element={<Redirect to={AI_PATH} />} />,
		<Route key="ai-visits" path="/ai/visits/*" element={<Redirect to={AI_PATH} />} />,
		<Route key="messages-chat" path="/messages/:conversationId" element={<LegacyConversation />} />,
		<Route key="people" path="/people/*" element={<Redirect to={AI_PATH} />} />,
		<Route key="contacts" path="/contacts/*" element={<Redirect to={AI_PATH} />} />,
	];
}
