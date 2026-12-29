export type ShareLinkSource = { kind: "messages"; messageIds: string[] } | { kind: "meeting"; meetingId: string };

/** The text must match the reviewed selection. The server verifies it against the source on publication. */
export interface CreateShareLinkInput {
	source: ShareLinkSource;
	text: string;
}

export interface PublicShareLink {
	code: string;
	expiresAt: string;
	kind: ShareLinkSource["kind"];
	text: string;
}

export interface ShareLinkList {
	links: PublicShareLink[];
}
