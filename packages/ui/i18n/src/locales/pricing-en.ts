export const pricingMessagesEn = {
	title: "How points work",
	preview:
		"All plans include daily points that reset at 04:00 Beijing time. Unused daily points do not roll over. Paid plans also include a separate pack of points every 30 days.",
	usageTitle: "What uses my quota?",
	usage:
		"Chats, tasks and tools share your daily quota. Summarizing a recording, processing a file or searching the web can use different amounts depending on the content and the steps involved.",
	balanceTitle: "How do I check usage?",
	balance:
		"Sign in and open Quota to see what’s left today and when it resets. Open Usage history to check individual tasks.",
	refillTitle: "What if I run out?",
	refill:
		"A reset card restores points you have spent today, up to the card value and your daily limit. Any unused card value expires when you use it. You can also use your plan pack or top up. Purchased top-ups do not expire.",
	subscriptionTitle: "When do I receive my points?",
	subscription:
		"Your first purchase adds the plan pack immediately and raises today’s allowance by the difference. Renewing the same plan adds the next pack immediately and extends your plan by 30 days. There is no automatic charge.",
	upgradeTitle: "What happens to my plan when I upgrade?",
	upgrade:
		"Pay the full price of a higher plan to start it immediately for 30 days. Your remaining time on the prior plan resumes afterward. Existing packs keep their original expiry dates. You cannot buy a lower plan while a higher one is active.",
	purpose: {
		main: "Chats with your assistant",
		background: "Schedules, recordings and background work",
		coding: "Subtasks that use connectors",
		external: "Other people talking to your assistant",
		tools: "Web searches, page reads and other paid tools",
	},
} as const;

type Widen<T> = T extends string ? string : { [K in keyof T]: Widen<T[K]> };

export type PricingMessages = Widen<typeof pricingMessagesEn>;
