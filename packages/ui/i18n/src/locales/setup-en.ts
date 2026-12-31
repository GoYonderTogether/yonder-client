export const setupMessagesEn = {
	next: "Continue",
	skip: "Skip",
	progress: "Setup progress",
	stepBot: "Your assistant",
	stepConnect: "This device",
	botTitle: "Your AI assistant",
	nextConnections: "Choose apps",
	discard: "Discard unsaved changes",
	connectOptional: "You can connect apps later in Settings.",
	botNameLabel: "Assistant name",
	botAvatarEdit: "Change assistant avatar",
	connectTitle: "Connect apps",
	connectMacTitle: "Let Yonder help you on this Mac too",
	connectIphoneTitle: "Let Yonder help you on this iPhone too",
	connectPrivacy: "Yonder only accesses what you allow. Disconnect anytime in “Connect apps”.",
	connectDone: "Continue",
	start: "Start chatting",
	finishFailed: "Could not finish setup. Please try again.",
} as const;

export type SetupMessages = { [K in keyof typeof setupMessagesEn]: string };
