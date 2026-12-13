export type ChannelProvider = "feishu" | "wechat";

export interface ChannelConnection {
	id: string;
	botId: string;
	provider?: ChannelProvider;
	brand: "feishu" | "lark" | "wechat";
	name: string | null;
	enabled: boolean;
	allowExternalDm: boolean;
	allowGroups: boolean;
	credentialState: "valid" | "invalid";
	status: "offline" | "connecting" | "connected" | "reconnecting" | "failed";
	missingPermissions: string[];
}

export type ChannelConversationAction = "allow" | "temporary" | "close" | "reset";

export interface ExternalChannelConversation {
	id: string;
	kind: "direct" | "group";
	title?: string | null;
	avatarUrl?: string | null;
	lastMessage?: string | null;
	state: "pending" | "open" | "temporary" | "closed";
	expiresAt: string | null;
	lastMessageAt: string;
}

export interface ExternalChannelMessagePage {
	items: {
		id: string;
		sender: "bot" | "external";
		name: string | null;
		text: string;
		createdAt: string;
		/** Bot messages only. Sent means accepted by the channel, not read by the recipient. */
		delivery?: "sent" | "failed" | "unknown";
	}[];
	before: string | null;
}

export interface ChannelAttempt {
	id: string;
	botId: string;
	provider?: ChannelProvider;
	verificationRequired?: boolean;
	state: "awaiting" | "connecting" | "completed" | "expired" | "cancelled" | "failed";
	expiresAt: string;
	connectionId: string | null;
	link: { url: string; expiresAt: string } | null;
}
