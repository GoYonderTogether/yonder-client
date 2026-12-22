/** First-run setup: meet your Bot + optional device-level connectors. */
export const setupMessagesEn = {
	progress: "Setup progress",
	stepBot: "Your Bot",
	stepConnect: "This device",
	botTitle: "Meet your Bot",
	botNameLabel: "Bot name",
	botAvatarEdit: "Change Bot avatar",
	connectTitle: "Connect this device",
	connectSkip: "Skip",
	connectDone: "Start chatting",
	next: "Next",
	start: "Start chatting",
	finishFailed: "Could not finish setup. Please try again.",
} as const;

export type SetupMessages = { [K in keyof typeof setupMessagesEn]: string };
