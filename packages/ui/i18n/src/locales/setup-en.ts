/** First-run setup: meet your Bot + optional device-level connectors. */
export const setupMessagesEn = {
	progress: "Setup progress",
	stepBot: "Your Bot",
	stepConnect: "This device",
	botTitle: "Meet your Bot",
	botNameLabel: "Bot name",
	botAvatarEdit: "Change Bot avatar",
	connectTitle: "Let Yonder get to know you better",
	connectMacTitle: "Let Yonder help you on this Mac too",
	connectIphoneTitle: "Let Yonder help you on this iPhone too",
	connectPrivacy: "Yonder only accesses what you allow. Disconnect anytime in “Connect apps”.",
	connectSkip: "Skip",
	connectDone: "Continue",
	next: "Next",
	start: "Start chatting",
	finishFailed: "Could not finish setup. Please try again.",
} as const;

export type SetupMessages = { [K in keyof typeof setupMessagesEn]: string };
