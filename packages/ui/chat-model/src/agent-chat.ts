import type { Conversation, ItemSummary, Message } from "@yonder/protocol";
import { conversationPeer } from "./conversation-peer.ts";

export function isTwoPartyAgentChat(conversation: Conversation, personId: string | undefined): boolean {
	return (
		conversation.kind === "direct" &&
		conversation.members.length === 2 &&
		conversation.members.some((member) => member.kind === "person" && member.memberId === personId) &&
		conversationPeer(conversation, personId)?.kind === "bot"
	);
}

export function activeAgentSubtasks(botId: string, subtasks: readonly ItemSummary[] | undefined) {
	return (subtasks ?? []).filter(
		(task) =>
			task.botMemberId === botId &&
			task.source === "subtask" &&
			task.state === "running" &&
			!task.endedAt &&
			!task.archived &&
			task.title.trim(),
	);
}

export function agentChatStatus(
	items: readonly Message[] | undefined,
	botId: string,
	subtasks: readonly ItemSummary[] | undefined,
): { kind: "typing" } | { kind: "processing"; titles: string[]; step: string | undefined } | undefined {
	const titles = activeAgentSubtasks(botId, subtasks).map((task) => task.title.trim());
	let step: string | undefined;
	for (let index = (items?.length ?? 0) - 1; index >= 0; index--) {
		const message = items?.[index];
		if (message?.senderId !== botId || message.run?.status !== "running") continue;
		step = message.run.current?.label.trim();
		if (step) break;
	}
	if (step) return { kind: "processing", titles, step };
	if (
		items?.some(
			({ senderId, run, streaming, body }) =>
				senderId === botId && streaming && body?.trim() && (!run || run.status === "running"),
		)
	)
		return { kind: "typing" };
	if (titles.length) return { kind: "processing", titles, step };
}
