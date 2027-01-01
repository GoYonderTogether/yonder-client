import type { BrandId } from "../brands.ts";
import type { Attachment } from "../chat/chat.ts";
import type { CustomRecordPreset } from "../connectors/records.ts";

export type PersonalRecordKind =
	| "note"
	| "recording"
	| "attachment"
	| "file"
	| "memory"
	| "event"
	| "item"
	| "message"
	| "place"
	| "photo";

/** A private note or a live reference to an original the owner can still access. */
export interface PersonalRecord {
	id: string;
	kind: PersonalRecordKind;
	/** ISO instant, or YYYY-MM-DD when only the local day is known. */
	at: string;
	endsAt?: string;
	title: string;
	text?: string;
	place?: string;
	location?: { lat: number; lng: number };
	tags: string[];
	attachments: Attachment[];
	pinned: boolean;
	saved: boolean;
	savedAt?: string;
	meetingId?: string;
	/** Related recording for a derived document or timeline entry. */
	sourceMeetingId?: string;
	schedule?: { kind: "daily" | "weekly"; atTime: string; weekdays: number[]; timezone: string };
	path?: string;
	entryId?: string;
	/** Present only for a verified single source, never inferred from the subject. */
	connector?: string;
	/** Granted text event only. Use a registered brand or the installed display name, never a source identifier. */
	recordSource?: { brand?: BrandId; name?: string; preset?: CustomRecordPreset };
	/** Owner-scoped opaque grouping key. Never a contact name or the upstream thread ID. */
	threadRef?: string;
	itemId?: string;
	conversationId?: string;
	messageId?: string;
	/** Version of the original chat message. Without it, render the saved text without private links. */
	messageVersion?: number;
	state?: string;
	durationMs?: number;
	updatedAt?: string;
	url?: string;
}

export interface PersonalRecordTag {
	name: string;
	count: number;
	pinned: boolean;
}

export interface RecordTagChange {
	name: string;
	action: "create" | "pin" | "unpin" | "forget";
}

export interface PersonalRecordPage {
	items: PersonalRecord[];
	nextCursor: string | null;
}

export interface PersonalRecordQuery {
	view?: "home" | "all";
	mode?: "files" | "map" | "topics" | "media" | "schedules";
	q?: string;
	tag?: string;
	fileType?: "links" | "audio" | "docs" | "other";
	/** Inclusive lower and exclusive upper ISO bounds. */
	from?: string;
	to?: string;
	kind?: PersonalRecordKind;
	place?: string;
	cursor?: string;
	limit?: number;
}

export interface CreatePersonalRecordRequest {
	clientNonce: string;
	text?: string;
	url?: string;
	place?: string;
	location?: { lat: number; lng: number };
	attachmentIds?: string[];
	tags?: string[];
	at?: string;
	pinned?: boolean;
}

export interface UpdatePersonalRecordRequest
	extends Partial<Omit<CreatePersonalRecordRequest, "clientNonce" | "location">> {
	location?: { lat: number; lng: number } | null;
	saved?: boolean;
}
