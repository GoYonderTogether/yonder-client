import { useData } from "@yonder/ui-data";
import { useSyncExternalStore } from "react";
import { ConversationPage } from "../pages/messages-page.tsx";

/**
 * The AI conversation as a side panel (computer, 12 第三节): sending from memory, ideas or tasks
 * opens it beside the page so the reply is seen without leaving what is being looked at.
 */
export function AiPanel({ conversationId }: { conversationId: string }) {
	const { realtime } = useData();
	const status = useSyncExternalStore(
		realtime.subscribe,
		() => realtime.status,
		() => "idle",
	);
	return <ConversationPage conversationId={conversationId} disconnected={status === "reconnecting"} />;
}
