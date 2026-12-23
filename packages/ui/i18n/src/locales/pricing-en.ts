/**
 * The public price page (额度方案 第十一节). Every figure is filled in from `/v1/quota/rates` and
 * `/v1/quota/config`; this table only supplies the words around them. Nothing here may name a
 * vendor or a model id.
 */
export const pricingMessagesEn = {
	title: "Prices",
	providerNote:
		"Your provider bills you for model use. Paid platform tools such as web search still use your separate tool allowance.",
	dailyExample:
		"Estimated share of a daily main grant for 1,000 input and 500 output tokens without caching. These estimates use base rates. Long inputs may have different rates. See usage for actual charges.",
	monthlyExample:
		"Estimated share of a monthly main grant for 1,000 input and 500 output tokens without caching. These estimates use base rates. Long inputs may have different rates. See usage for actual charges.",
	exampleCost: "Main quota used",
	details: "View detailed rates",
	grantDetails: "View grant amounts",
	daily: "Daily grant",
	allowanceNote: "Each allowance is separate. See Quota for your balance and next refill.",
	conversion: "1 yuan buys {{quota}} quota.",
	modelTitle: "Example cost of a reply",
	modelNote: "Yuan per million tokens.",
	tier: "Tier",
	input: "Input",
	output: "Output",
	cacheWrite: "Cache write",
	cacheRead: "Cache read",
	multiple: "{{multiple}}× {{baseline}}",
	toolsTitle: "Platform tools",
	tool: "Tool",
	perCall: "Tool allowance per call",
	grantsTitle: "What each allowance covers",
	signup: "On sign-up",
	monthly: "Every month",
	monthlyNote: "Monthly quota is spent first and expires at the end of the month.",
	rulesTitle: "Each balance",
	purpose: {
		main: "Chats with your Bot",
		background: "Schedules, recordings and background work",
		coding: "Subtasks that use connectors",
		external: "Other people talking to your Bot",
		tools: "Web searches, page reads and other paid tools",
	},
	overflowYes: "When spent, drawn from main at {{rate}}×, keeping main at {{floor}} or more.",
	overflowNo: "Never drawn from main.",
	noFloor: "When spent, drawn from main at {{rate}}×.",
	inviteTitle: "Invites",
	inviteRule:
		"Based on one recurring main grant, you receive {{inviter}} and your friend receives {{invitee}}. Up to {{maxInvites}} friends count.",
	loadFailed: "Could not load the prices.",
	retry: "Try again",
} as const;

type Widen<T> = T extends string ? string : { [K in keyof T]: Widen<T[K]> };

export type PricingMessages = Widen<typeof pricingMessagesEn>;
