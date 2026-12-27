/** First-run setup: meet your Bot + optional device-level connectors. */
export const setupMessagesEn = {
	progress: "Setup progress",
	stepBot: "Your Bot",
	stepConnect: "This device",
	botTitle: "Hi, I’m {{name}}.",
	rename: "Change name",
	greeting: "Tell me what’s on your mind.",
	discard: "Discard unsaved changes",
	connectOptional: "You can start chatting now and connect apps later in Settings.",
	botNameLabel: "Bot name",
	botAvatarEdit: "Change Bot avatar",
	connectTitle: "Let Yonder get to know you better",
	connectMacTitle: "Let Yonder help you on this Mac too",
	connectIphoneTitle: "Let Yonder help you on this iPhone too",
	connectPrivacy: "Yonder only accesses what you allow. Disconnect anytime in “Connect apps”.",
	connectDone: "Continue",
	start: "Start chatting",
	finishFailed: "Could not finish setup. Please try again.",
} as const;

export type SetupMessages = { [K in keyof typeof setupMessagesEn]: string };
