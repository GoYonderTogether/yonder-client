import type { MemoryUpdateChange } from "./chat.ts";
import type { ItemSummary } from "./items.ts";

export interface BotStatusEntry {
	id: string;
	kind: "schedule" | "reply" | "memory" | "background" | "grant" | "visit" | "question" | "confirmation" | "outward";
	botId: string;
	at: string;
	title?: string;
	detail?: string;
	state?: string;
	labels?: string[];
	conversationId: string;
	conversationTitle?: string;
	messageId?: string;
	targetId?: string;
	memoryChanges?: MemoryUpdateChange[];
	expiresAt?: string;
}

export interface BotStatusHistory {
	activity: BotStatusEntry[];
	pending: BotStatusEntry[];
	items?: ItemSummary[];
}
