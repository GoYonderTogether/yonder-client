/** A confirmed or unambiguous owner-private reference into the exact stored message body.
 * Offsets count Unicode code points, start inclusive, end exclusive. */
export interface PersonTextReference {
	start: number;
	end: number;
	quote: string;
	entityId: string;
	state: "confirmed" | "suggested";
}

/** Read separately from Message. Never persist these in a shared chat, quote or export. */
export interface MessagePersonReferences {
	messageId: string;
	version: number;
	references: PersonTextReference[];
}
