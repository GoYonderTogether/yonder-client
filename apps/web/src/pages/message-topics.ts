import type { CachedMessage } from "@yonder/ui-data";
import { shortTaskTitle } from "./short-task-title.ts";

export type Topic = { id: string; title: string };

// A reply can carry links without visible text. Keep them on its prompt as well.
export function messageTopics(items: readonly CachedMessage[]) {
	const topics = new Map<string, Map<string, Topic>>();
	function add(messageId: string, topic: Topic) {
		const linked = topics.get(messageId) ?? new Map<string, Topic>();
		linked.set(topic.id, { id: topic.id, title: shortTaskTitle(topic.title) });
		topics.set(messageId, linked);
	}
	for (const message of items) {
		if (message.recalled) continue;
		const card = message.taskSession ?? message.meeting;
		if (card) add(message.id, card);
		for (const { ref } of message.run?.activity ?? []) {
			if (ref?.kind !== "item") continue;
			add(message.id, ref);
			if (message.run?.userMessageId) add(message.run.userMessageId, ref);
		}
	}
	return {
		all(messageId: string) {
			return Array.from(topics.get(messageId)?.values() ?? []);
		},
		single(messageId: string) {
			const linked = topics.get(messageId);
			return linked?.size === 1 ? linked.values().next().value : undefined;
		},
	};
}
