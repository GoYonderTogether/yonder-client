export const pricingMessagesEn = {
	title: "How points work",
	preview:
		"Points in the plan preview let you compare monthly allowances. Switching plans in the preview leaves your available quota unchanged.",
	usageTitle: "What uses my quota?",
	usage:
		"Chats, tasks and tools share your daily quota. Summarizing a recording, processing a file or searching the web can use different amounts depending on the content and the steps involved.",
	balanceTitle: "How do I check usage?",
	balance:
		"Sign in and open Quota to see what’s left today and when it resets. Open Usage history to check individual tasks.",
	refillTitle: "What if I run out?",
	refill:
		"Your daily quota resets automatically. Unused quota doesn’t roll over. If you have a reset card, you can refill your daily quota early.",
	purpose: {
		main: "Chats with your Bot",
		background: "Schedules, recordings and background work",
		coding: "Subtasks that use connectors",
		external: "Other people talking to your Bot",
		tools: "Web searches, page reads and other paid tools",
	},
} as const;

type Widen<T> = T extends string ? string : { [K in keyof T]: Widen<T[K]> };

export type PricingMessages = Widen<typeof pricingMessagesEn>;
