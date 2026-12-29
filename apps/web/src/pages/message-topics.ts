import type { CachedMessage } from "@yonder/ui-data";
import { shortTaskTitle } from "./short-task-title.ts";

type Topic = { id: string; title: string };

// Keep all associations for quoting. Hide only adjacent repetitions of the same visible chip.
export function messageTopics(items: readonly CachedMessage[], focusedItemId?: string) {
	const topics = new Map<string, Map<string, Topic>>();
	const repeated = new Map<string, Set<string>>();
	function add(messageId: string, topic: Topic) {
		const linked = topics.get(messageId) ?? new Map<string, Topic>();
		linked.set(topic.id, { id: topic.id, title: shortTaskTitle(topic.title) });
		topics.set(messageId, linked);
	}
	let previous = new Set<string>();
	for (const message of items) {
		const current = new Set<string>();
		if (!message.recalled) {
			const card = message.taskSession ?? message.meeting;
			if (card) {
				add(message.id, card);
				current.add(card.id);
			}
			for (const { ref } of message.run?.activity ?? []) {
				if (ref?.kind !== "item") continue;
				add(message.id, ref);
				if (message.run?.userMessageId) add(message.run.userMessageId, ref);
				if (ref.id === focusedItemId || previous.has(ref.id) || card?.id === ref.id) {
					const ids = repeated.get(message.id) ?? new Set<string>();
					ids.add(ref.id);
					repeated.set(message.id, ids);
				}
				current.add(ref.id);
			}
		}
		previous = current;
	}
	return {
		repeated,
		single(messageId: string) {
			const linked = topics.get(messageId);
			return linked?.size === 1 ? linked.values().next().value : undefined;
		},
	};
}
