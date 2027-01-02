/** Event.context shapes. Unlisted keys are disallowed. Fields not in "required" may be omitted. */
export const CUSTOM_RECORD_PRESETS = {
	/** A known conversation whose type or speaker the source cannot establish. */
	message: { required: ["thread"], optional: ["sender"] },
	direct: { required: ["thread", "sender"], optional: [] },
	group: { required: ["thread", "sender"], optional: [] },
	assistant: { required: ["thread", "role"], optional: ["sender"] },
	feed: { required: ["sender"], optional: ["thread", "link"] },
	link: { required: ["link"], optional: ["thread", "sender"] },
} as const;
export type CustomRecordPreset = keyof typeof CUSTOM_RECORD_PRESETS;
export type CustomRecordIdentity = { id: string; name: string; avatar?: string };
export interface CustomRecordContext {
	preset: CustomRecordPreset;
	thread?: CustomRecordIdentity;
	sender?: CustomRecordIdentity;
	role?: "user" | "assistant" | "system" | "tool";
	link?: { url: string; title: string; image?: string; views?: number };
}
/** On reads, sender and thread IDs are opaque account- and connection-bound references.
 * Image fields are private attachment IDs, never URLs. */
export interface CustomRecordView {
	eventId: string;
	brand: string;
	source: string;
	title: string;
	occurredAt: string;
	direction: "incoming" | "outgoing" | "unknown";
	context: CustomRecordContext;
	text: string;
	senderEntityId?: string;
	threadEntityId?: string;
}
