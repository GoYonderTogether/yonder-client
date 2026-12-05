import type { Conversation } from "@yonder/protocol";

/** A group remark is a viewer-only display preference, never the group's canonical name. */
export function conversationDisplayTitle(conversation: Pick<Conversation, "kind" | "groupRemark" | "title">) {
	return (conversation.kind === "group" ? conversation.groupRemark || null : null) ?? conversation.title;
}
