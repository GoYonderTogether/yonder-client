import { useBot, useContacts, useConversations, usePerson } from "@yonder/ui-data";
import { useEffect } from "react";
import { Navigate, Route, useLocation, useParams } from "react-router";
import { AI_PATH, conversationPath, PEOPLE_CONTACTS_PATH, PEOPLE_ENABLED, PEOPLE_PATH } from "./conversation-path.ts";

/** Keep the query, hash and navigation state of legacy links. */
function Redirect({ to }: { to: string }) {
	const { search, hash, state } = useLocation();
	return <Navigate to={`${to}${search}${hash}`} state={state} replace />;
}

function LegacyContacts() {
	const { pathname } = useLocation();
	return <Redirect to={`${PEOPLE_CONTACTS_PATH}${pathname.slice("/contacts".length)}`} />;
}
function LegacyConversation() {
	const { conversationId = "" } = useParams();
	const { search, hash, state } = useLocation();
	const person = usePerson();
	const bot = useBot();
	const contacts = useContacts();
	const conversations = useConversations();
	const conversation = conversations.data?.items.find((item) => item.id === conversationId);
	// A persisted list can predate the notification. Refresh a cache miss once before leaving its URL.
	const refresh = PEOPLE_ENABLED && !conversation && conversations.isSuccess && !conversations.isFetchedAfterMount;
	const { refetch } = conversations;
	useEffect(() => {
		if (refresh) void refetch({ cancelRefetch: false });
	}, [refresh, refetch]);
	if (refresh || conversations.isPending || contacts.isPending) return null;
	const to = conversation
		? conversationPath(conversation, { personId: person?.id, bot, contacts: contacts.data?.items })
		: PEOPLE_ENABLED
			? PEOPLE_PATH
			: AI_PATH;
	return <Navigate to={`${to}${search}${hash}`} state={state} replace />;
}

export function legacyRedirectRoutes() {
	return [
		<Route key="ideas" path="/ideas/*" element={<Redirect to={AI_PATH} />} />,
		<Route key="messages" path="/messages" element={<Redirect to={PEOPLE_ENABLED ? PEOPLE_PATH : AI_PATH} />} />,
		<Route key="messages-main" path="/messages/main" element={<Redirect to={AI_PATH} />} />,
		<Route key="visits" path="/messages/bot-visits/*" element={<Redirect to={AI_PATH} />} />,
		<Route key="ai-visits" path="/ai/visits/*" element={<Redirect to={AI_PATH} />} />,
		<Route key="messages-chat" path="/messages/:conversationId" element={<LegacyConversation />} />,
		!PEOPLE_ENABLED && <Route key="people" path="/people/*" element={<Redirect to={AI_PATH} />} />,
		<Route
			key="contacts"
			path="/contacts/*"
			element={PEOPLE_ENABLED ? <LegacyContacts /> : <Redirect to={AI_PATH} />}
		/>,
	];
}
