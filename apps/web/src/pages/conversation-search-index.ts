import {
	attachmentsOutsideQuestionCard,
	emptyRowReason,
	optionCardAttachments,
	voicePresentation,
} from "@yonder/chat-model";
import type { Attachment, Message } from "@yonder/protocol";
import { splitExcerpt } from "../app/composer-quote.tsx";
import { searchDocument } from "./message-preview.ts";

export const allCategories = ["all", "messages", "file", "links", "image"] as const;
export type SearchKind = (typeof allCategories)[number];

type Candidate = {
	message: Message;
	category: Exclude<SearchKind, "all">;
	text: string;
	attachment?: Attachment;
	doc?: ReturnType<typeof searchDocument>;
};

// Match the entry's displayed words. Cards can replace a stored body entirely.
function displayedText(message: Message, showVoice: boolean) {
	if (message.outwardRequest) return message.outwardRequest.owner?.question ?? message.body;
	if (message.questionCard) return message.questionCard.questions.map((q) => q.question).join("\n\n");
	if (showVoice && !message.options?.length) return null;
	const excerpt = message.replyTo && message.body ? splitExcerpt(message.body) : undefined;
	return [excerpt?.text ?? message.body, message.meeting?.title, !message.connectorIntake && message.taskSession?.title]
		.filter(Boolean)
		.join("\n\n");
}

export function indexConversation(messages: readonly Message[], kind: SearchKind = "all") {
	const delivered = new Set(messages.flatMap((m) => (m.outwardRequest?.result && m.replyToId ? [m.replyToId] : [])));
	const index: Candidate[] = [];
	for (const message of messages) {
		if (
			message.recalled ||
			message.type !== "text" ||
			message.friendRequestId ||
			message.channelAttemptId ||
			delivered.has(message.id) ||
			emptyRowReason(message, { recordingNotes: true, taskSessions: true })
		)
			continue;
		const { attachments } = optionCardAttachments(message);
		const { voice, showVoice } = voicePresentation(message, attachments);
		if (kind !== "file" && kind !== "image") {
			const body = displayedText(message, showVoice);
			if (body) {
				const doc = searchDocument(body);
				if (kind !== "links" && doc.value.trim()) index.push({ message, category: "messages", text: doc.value, doc });
				if (kind !== "messages") for (const text of doc.urls) index.push({ message, category: "links", text });
			}
		}
		if (kind === "messages" || kind === "links" || message.outwardRequest || voice) continue;
		const visibleAttachments = message.questionCard ? attachmentsOutsideQuestionCard(message) : attachments;
		for (const attachment of visibleAttachments) {
			const category = attachment.kind;
			if ((category === "file" || category === "image") && (kind === "all" || kind === category)) {
				index.push({ message, category, text: attachment.name, attachment });
			}
		}
	}
	return index;
}

export function searchConversation(index: readonly Candidate[], query: string, sender = "") {
	const search = query.trim().toLowerCase();
	return index
		.filter(({ message, text }) => (!sender || message.senderId === sender) && text.toLowerCase().includes(search))
		.reverse();
}
