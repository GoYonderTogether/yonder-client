import type { Attachment } from "../chat/chat.ts";
import type { Timestamp } from "../common/error.ts";
import type { CustomRecordView } from "../connectors/records.ts";

import type { EntityType } from "./entities.ts";

/**
 * The memory timeline. The server records raw events (chat messages, meeting recordings, finished
 * tasks; later device signals and outside group chats), an AI pass organizes each day's events into
 * a few entries and decides how much room each one deserves, and the client only renders them.
 * Dates are the owner's local calendar dates, `YYYY-MM-DD`.
 */

/** What kind of material an entry is mostly about. The client gives each one colour and icon. */
export type MemoryKind = "place" | "photo" | "doc" | "voice" | "chat" | "ai" | "other";

/**
 * How much room an entry takes, chosen by how much it matters:
 * `line` one short sentence and a link; `note` a title, two lines, attachments and tags;
 * `media` a title and a strip of photos or video; `moment` a big occasion with a photo mosaic.
 */
export type MemorySize = "line" | "note" | "media" | "moment";

export type MemoryVisibility = "private" | "public" | "secret";
export type MemoryWeight = 0 | 1 | 2 | 3;

/** A more specific icon for everyday activity; null uses the kind's icon. */
export type MemoryActivity =
	| "sleep"
	| "walk"
	| "run"
	| "bike"
	| "car"
	| "train"
	| "flight"
	| "food"
	| "coffee"
	| "music"
	| "calendar"
	| "camp"
	| "book"
	| "nature"
	| "water";

/** A photo or video the AI picked for the entry. The bytes come from the attachment endpoint. */
export interface MemoryMedia {
	attachment: Attachment;
	/** Set for video. */
	durationMs: number | null;
}

/** A document, recording, chat, web page or other source an entry cites. */
export interface MemoryMaterial {
	id: string;
	kind: MemoryKind;
	label: string;
	/** One line under the label, such as "32 min, transcribed" or a folder. */
	detail: string | null;
	/** Opens in the in-app reader when set. */
	attachment: Attachment | null;
	/** The original is on a device and has no cloud attachment to open. */
	onDevice?: true;
	/** An `https` page to open when there is no attachment. */
	url: string | null;
}

export interface MemoryPerson {
	name: string;
	avatarUrl: string | null;
}

/** Where tapping a source goes. */
export type MemoryTarget =
	| { type: "conversation"; conversationId: string; messageId: string | null }
	| { type: "schedules" };

/** The raw events an entry was organized from, grouped by where they came from. */
export interface MemorySource {
	record?: CustomRecordView;
	kind: "chat" | "meeting" | "task" | "source";
	/** Only when the evidence itself identifies the source. */
	origin?:
		| "qq-mail"
		| "mail"
		| "wechat"
		| "wechat-moments"
		| "photo"
		| "document"
		| "location"
		| "recording"
		| "codex"
		| "chatgpt"
		| "claude"
		| "antigravity";
	/** Imported AI IDs or a WeChat thread alias and local event ID. Never URLs. */
	reference?: { threadId: string; messageId: string };
	/** The conversation, meeting or task title. */
	title: string;
	/** How many events from this source the entry uses. */
	count: number;
	target: MemoryTarget | null;
	/** Original chat event time. The link opens today's accessible version of the message. */
	messageAt?: string;
	messageEdited?: boolean;
	messageExcerpt?: string;
	/** Direction of the imported WeChat message relative to the owner. */
	messageDirection?: "incoming" | "outgoing" | "unknown";
	/** Set on a meeting source: the card opens that meeting in its conversation (24 第七节). */
	meetingId?: string;
	/** Recorded audio duration when known, excluding pauses. */
	durationMs?: number;
}

/** Another entry this one continues or led to. */
export interface MemoryLink {
	date: string;
	entryId: string;
	/** Says how they relate, for example "Led to Monday's plan". */
	label: string;
}

/**
 * One thing the Bot could not settle and wants the owner to answer, on the timeline where it
 * matters: one question, its guess, and the options the evidence supports. The owner answers with
 * an option or in their own words; the answer is kept as a statement the next pass reads.
 */
export interface MemoryQuestion {
	id: string;
	/** Participant names may be selected together and submitted as the owner's own text. */
	kind?: "participants";
	/** The specific profile the owner is being asked about. */
	entityId?: string;
	prompt: string;
	/** Hint written alongside this question for the owner's free-form answer. */
	customPlaceholder?: string;
	options: { id: string; label: string }[];
	/** What the Bot thinks the answer is, shown as its own voice under the question. */
	guess: string | null;
	answer: { optionId: string | null; text: string | null; answeredAt: Timestamp } | null;
}

export interface MemoryEntry {
	id: string;
	visibility: MemoryVisibility;
	weight: MemoryWeight;
	size: MemorySize;
	kind: MemoryKind;
	activity: MemoryActivity | null;
	at: Timestamp;
	/** Set when the entry lasts, such as an outing. */
	endsAt: Timestamp | null;
	title: string;
	/** The short version: two lines under a `note`, the first lines of the opened view on others. */
	text: string | null;
	/** The organized account, shown in full once the entry is opened. */
	body: string | null;
	/** Where a `moment` took place. */
	place: string | null;
	/** Approximate device position, when corroborated by the linked event. */
	location?: { lat: number; lng: number };
	media: MemoryMedia[];
	/** Photos and videos kept for the entry, including any not sent in `media`. */
	mediaCount: number;
	materials: MemoryMaterial[];
	tags: string[];
	people: MemoryPerson[];
	/** Live entity links visible on the owner’s timeline. */
	entities?: { id: string; name: string; type: EntityType }[];
	quote: { text: string; source: string } | null;
	/** The Bot's open question about this entry; absent on older entries, which show nothing extra. */
	question?: MemoryQuestion;
	links: MemoryLink[];
	/** What the entry was organized from; empty for planned entries. */
	sources: MemorySource[];
	/** Only the organizer's own entries can be deleted; planned entries come from their plan. */
	deletable: boolean;
}

/** Time spent in one place; the entries inside happened there. */
export interface MemoryStay {
	/** The complete parent card for its detail, sources and media. */
	entry?: MemoryEntry;
	id: string;
	/** Where the owner was; an empty string when the organizer only knows the span, not the place. */
	place: string;
	area: string | null;
	startsAt: Timestamp;
	/** Null while the owner is still there. */
	endsAt: Timestamp | null;
	/** What the span was about, when the organizer knew more than a place ("在梅岭礼堂听了一上午课"). */
	title: string | null;
	/** One grey line under the title; null when there is nothing more to say. */
	text: string | null;
	entries: MemoryEntry[];
}

export type MemoryBlock = { type: "entry"; entry: MemoryEntry } | { type: "stay"; stay: MemoryStay };

export interface MemoryDay {
	date: string;
	/**
	 * `organizing` while new events of the day wait for or are in the AI pass; `failed` when the last
	 * pass failed, with the real reason in `failure`.
	 */
	state: "ready" | "organizing" | "failed";
	failure: string | null;
	digest: { steps: number | null; places: number; photos: number };
	/** `/digests/day/<date>.md` when the day has a daily summary; null when it was skipped or not run. */
	digestPath: string | null;
	/**
	 * `/digests/week/<week>.md` on the newest day of a week that has a week summary; the timeline
	 * draws it above that week. Null or absent when the week has none.
	 */
	weekDigestPath?: string | null;
	/** In time order, oldest first. Today may include planned entries after now. */
	blocks: MemoryBlock[];
}

/**
 * `GET /v1/memory/days?cursor=&tz=`: days newest first, today included, days with nothing left
 * out. The first page covers about two weeks; pass `nextCursor` for older days. `tz` is the
 * device's IANA time zone; the server files events into calendar days in it.
 */
export interface MemoryDayPage {
	items: MemoryDay[];
	nextCursor: string | null;
}

/** `PATCH /v1/memory/entries/:id`. An edited entry is never rewritten by the organizer again. */
export interface UpdateMemoryRequest {
	title?: string;
	text?: string | null;
	body?: string | null;
}

/** `POST /v1/memory/entries/:id/answer`: the owner's answer to the entry's question. */
export interface AnswerMemoryQuestionRequest {
	/** The chosen option; absent when the owner writes their own answer. */
	optionId?: string;
	text?: string;
}

/** Verified direct evidence the signed-in owner can open. No external URL is supplied. */
export interface OwnerUnderstandingEvidence {
	eventId: string;
	messageId: string;
	conversationId: string;
	occurredAt: Timestamp;
}

export interface OwnerUnderstandingStatement {
	id: string;
	kind: "fact" | "preference" | "commitment" | "plan" | "relation" | "habit";
	origin: "stated";
	speaker: "owner";
	text: string;
	quote: string;
	confidence: number;
	status: "active";
	supersedesId: string | null;
	validFrom: Timestamp;
	validUntil: Timestamp | null;
	firstSeen: Timestamp;
	reinforcedAt: Timestamp;
	source: OwnerUnderstandingEvidence;
}

/** GET /v1/memory/understanding. This first surface includes only verified owner chat. */
export interface OwnerUnderstandingResponse {
	groups: {
		source: "chat";
		/** Distinct cited events in this response, not the number of imported items. */
		evidenceCount: number;
		learned: OwnerUnderstandingStatement[];
		inferred: [];
		uncertain: [];
	}[];
}
