import type { CachedMessage } from "@yonder/ui-data";
import { DeviceFileLink } from "./device-file-link.tsx";
import { LongMessageCollapse } from "./long-message-collapse.tsx";
import { MessageContent } from "./message-content.tsx";

export function ConversationMessageBody({
	message,
	self,
	sharedConversation,
	sourceMessages,
	deviceFiles,
	collapse,
}: {
	message: CachedMessage;
	self: boolean;
	sharedConversation: boolean | undefined;
	sourceMessages: ReadonlyMap<string, CachedMessage> | undefined;
	deviceFiles: boolean;
	collapse?: boolean;
}) {
	if (!message.body) return null;
	if (message.questionReply)
		return <span className="message-content whitespace-pre-wrap break-words">{message.body}</span>;
	const content = (
		<MessageContent
			body={message.body}
			sharedSources={sharedConversation ? sourceMessages : undefined}
			fromPerson={message.senderKind === "person"}
			enableReferences={message.senderKind === "bot" && Boolean(sourceMessages)}
			streaming={message.streaming}
			DeviceFileLink={deviceFiles ? DeviceFileLink : undefined}
		/>
	);
	return collapse ? (
		<LongMessageCollapse self={self} streaming={Boolean(message.streaming)}>
			{content}
		</LongMessageCollapse>
	) : (
		content
	);
}
