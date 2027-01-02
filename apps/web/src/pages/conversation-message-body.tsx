import type { PersonTextReference } from "@yonder/protocol";
import type { CachedMessage } from "@yonder/ui-data";
import { lazy, type ReactNode, Suspense } from "react";
import { PreviewBoundary } from "../preview/preview-boundary.tsx";
import { DeviceFileLink } from "./device-file-link.tsx";
import { LongMessageCollapse } from "./long-message-collapse.tsx";
import { MessageContent } from "./message-content.tsx";

const ReplyUI = lazy(() => import("./reply-ui.tsx"));

export function ConversationMessageBody({
	message,
	self,
	sharedConversation,
	sourceMessages,
	deviceFiles,
	personReferences,
	recordingQuote,
	collapse,
}: {
	message: CachedMessage;
	self: boolean;
	sharedConversation: boolean | undefined;
	sourceMessages: ReadonlyMap<string, CachedMessage> | undefined;
	deviceFiles: boolean;
	personReferences?: readonly PersonTextReference[] | undefined;
	recordingQuote?: ReactNode;
	collapse?: boolean;
}) {
	if (!message.body) return null;
	if (message.questionReply)
		return <span className="message-content whitespace-pre-wrap break-words">{message.body}</span>;
	const content = recordingQuote ?? (
		<MessageContent
			body={message.body}
			sharedSources={sharedConversation ? sourceMessages : undefined}
			fromPerson={message.senderKind === "person"}
			enableReferences={message.senderKind === "bot" && Boolean(sourceMessages)}
			streaming={message.streaming}
			DeviceFileLink={deviceFiles ? DeviceFileLink : undefined}
			personReferences={personReferences}
		/>
	);
	const fallback = collapse ? (
		<LongMessageCollapse key={message.id} messageId={message.id} self={self} streaming={Boolean(message.streaming)}>
			{content}
		</LongMessageCollapse>
	) : (
		content
	);
	if (
		!message.replyUI ||
		message.type !== "text" ||
		message.senderKind !== "bot" ||
		message.streaming ||
		sharedConversation
	)
		return fallback;
	return (
		<PreviewBoundary key={`${message.id}:${message.version}`} fallback={fallback}>
			<Suspense fallback={fallback}>
				<ReplyUI value={message.replyUI} fallback={fallback} />
			</Suspense>
		</PreviewBoundary>
	);
}
