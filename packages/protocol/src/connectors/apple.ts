/**
 * The Apple connectors' own operations and results (`apple-calendar`, `apple-photos`, `apple-notes`,
 * `apple-voice-memos`), in their own module because `connectors.ts` is already near its length
 * limit and they share no types with the file and terminal families beyond `Attachment`.
 */

import type { Attachment } from "../chat/chat.ts";
import { APPLE_LOCATION_OPERATIONS, type AppleLocationResult } from "./apple-location.ts";

/** Device readiness version that supports Yonder countdown timers and stopwatch. */
export const APPLE_CLOCK_TOOLS_VERSION = 13;

/** These requests require an explicit target and native v15 support. Files require a scoped directory grant; other requests require per-command confirmation. */
export const APPLE_CONFIRM_TOOLS_VERSION = 15;
/** Same bound as the native attachment envelope, before staging. */
export const APPLE_ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;
export const APPLE_CONFIRM_OPERATIONS = [
	"apple_files_list",
	"apple_files_read",
	"apple_mail_attachments_list",
	"apple_mail_attachment_read",
	"apple_reminders_create_configured",
	"apple_music_library_search",
	"apple_music_library_current",
	"apple_music_library_play",
] as const satisfies readonly AppleConnectorOperation[];
export type AppleConfirmedOperation = (typeof APPLE_CONFIRM_OPERATIONS)[number];
export function isAppleConfirmedOperation(operation: string): operation is AppleConfirmedOperation {
	return APPLE_CONFIRM_OPERATIONS.some((candidate) => candidate === operation);
}

export const APPLE_OPERATIONS = {
	...APPLE_LOCATION_OPERATIONS,
	"apple-files": ["apple_files_list", "apple_files_read"],
	"apple-alarms": ["apple_alarms_list", "apple_timers_list", "apple_stopwatch_read"],
	"apple-alarms-write": [
		"apple_alarms_create",
		"apple_alarms_cancel",
		"apple_timers_create",
		"apple_timers_pause",
		"apple_timers_resume",
		"apple_timers_cancel",
		"apple_stopwatch_start",
		"apple_stopwatch_pause",
		"apple_stopwatch_resume",
		"apple_stopwatch_lap",
		"apple_stopwatch_reset",
	],
	"apple-contacts": ["apple_contacts_list", "apple_contacts_read"],
	"apple-contacts-write": ["apple_contacts_create", "apple_contacts_update", "apple_contacts_label"],
	"apple-reminders": ["apple_reminders_list", "apple_reminders_read"],
	"apple-reminders-write": ["apple_reminders_create", "apple_reminders_update", "apple_reminders_create_configured"],
	"apple-music": ["apple_music_read", "apple_music_library_search", "apple_music_library_current"],
	"apple-music-write": ["apple_music_playback", "apple_music_library_play"],
	"apple-mail": ["apple_mail_list", "apple_mail_read", "apple_mail_attachments_list", "apple_mail_attachment_read"],
	"apple-mail-write": ["apple_mail_update", "apple_mail_reply_draft"],
	"apple-calendar": ["apple_calendar_list", "apple_calendar_read"],
	"apple-photos": ["apple_photos_list", "apple_photos_read"],
	"apple-notes": ["apple_notes_list", "apple_notes_read", "apple_notes_attachment_read"],
	"apple-notes-write": ["apple_notes_create", "apple_notes_append", "apple_notes_replace"],
	"apple-voice-memos": ["apple_voice_memos_list", "apple_voice_memos_read", "apple_voice_memos_transcribe"],
} as const;

export type AppleConnectorId = keyof typeof APPLE_OPERATIONS;

export type AppleStopwatchOperation =
	| "apple_stopwatch_read"
	| "apple_stopwatch_start"
	| "apple_stopwatch_pause"
	| "apple_stopwatch_resume"
	| "apple_stopwatch_lap"
	| "apple_stopwatch_reset";

export type AppleConnectorOperation = (typeof APPLE_OPERATIONS)[AppleConnectorId][number] | "apple_photos_image";

export function isAppleConnector(id: string): id is AppleConnectorId {
	return Object.hasOwn(APPLE_OPERATIONS, id);
}

export interface AppleSourceIdentity {
	globalId?: string;
	contentSha256?: string;
}

export interface AppleNoteAttachment {
	id: string;
	name: string;
	mimeType: string;
	size?: number;
}

export interface AppleCalendarEvent {
	id: string;
	title: string;
	startsAt: string;
	endsAt: string;
	allDay: boolean;
	calendar: string;
	sourceIdentity?: AppleSourceIdentity;
}

export interface AppleContactSummary {
	id: string;
	name: string;
	organization: string;
}

export interface AppleReminderSummary {
	id: string;
	title: string;
	calendar: string;
	dueAt: string | null;
	completed: boolean;
}

export interface AppleMailSummary {
	id: string;
	subject: string;
	sender: string;
	receivedAt: string | null;
	read: boolean;
	flagged: boolean;
}

export interface AppleAlarmSummary {
	id: string;
	title: string;
	atMs: number;
	state: "scheduled" | "countdown" | "paused" | "alerting";
}

export interface AppleTimerSummary {
	id: string;
	title: string;
	durationSeconds: number;
	state: "countdown" | "paused" | "alerting";
	remainingMs: number;
	endsAtMs?: number;
}

export interface AppleStopwatchSnapshot {
	state: "idle" | "running" | "paused";
	elapsedMs: number;
	laps: { elapsedMs: number; lapMs: number }[];
}

export type AppleConnectorResult =
	| AppleLocationResult
	| {
			kind: "apple_files_list";
			entries: { name: string; relativePath: string; directory: boolean; size: number }[];
			more: boolean;
			nextOffset: number | null;
	  }
	| { kind: "apple_files_read"; path: string; attachment: Attachment }
	| {
			kind: "apple_mail_attachments_list";
			id: string;
			version: string;
			attachments: { id: string; name: string; mimeType: string; size: number; downloaded: boolean }[];
			more: boolean;
	  }
	| { kind: "apple_mail_attachment_read"; id: string; attachmentId: string; attachment: Attachment }
	| {
			kind: "apple_music_library_search";
			tracks: { id: string; title: string; artist: string }[];
			more: boolean;
			nextOffset: number;
	  }
	| { kind: "apple_music_library_current"; id: string }
	| { kind: "apple_music_library_play"; id: string; action: "play" | "next" | "previous"; dispatched: true }
	| {
			kind: "apple_reminders_create_configured";
			reminder: AppleReminderSummary & {
				notes: string;
				truncated: boolean;
				version: string;
				calendarId: string;
				recurrence: "daily" | "weekly" | "monthly" | "yearly" | null;
			};
	  }
	| { kind: "apple_timers_list"; timers: AppleTimerSummary[]; more: boolean }
	| ({ kind: "apple_timers_create" | "apple_timers_pause" | "apple_timers_resume" } & AppleTimerSummary)
	| { kind: "apple_timers_cancel"; id: string; cancelled: true }
	| ({ kind: AppleStopwatchOperation } & AppleStopwatchSnapshot)
	| { kind: "apple_alarms_list"; alarms: AppleAlarmSummary[]; more: boolean }
	| ({ kind: "apple_alarms_create" } & AppleAlarmSummary)
	| { kind: "apple_alarms_cancel"; id: string; cancelled: true }
	| {
			kind: "apple_music_read";
			track: {
				title: string;
				artist: string;
				state: "playing" | "paused" | "stopped" | "other";
				durationSeconds: number;
				positionSeconds: number;
				version: string;
			};
	  }
	| { kind: "apple_music_playback"; action: "play" | "pause" | "seek" }
	| { kind: "apple_mail_list"; messages: AppleMailSummary[]; more: boolean }
	| { kind: "apple_mail_read"; message: AppleMailSummary & { body: string; truncated: boolean; version: string } }
	| { kind: "apple_mail_reply_draft"; id: string; draftId: string; subject: string; saved: true }
	| { kind: "apple_mail_update"; id: string; field: "read" | "flagged"; value: boolean }
	| { kind: "apple_reminders_list"; reminders: AppleReminderSummary[]; more: boolean }
	| {
			kind: "apple_reminders_read" | "apple_reminders_create" | "apple_reminders_update";
			reminder: AppleReminderSummary & { notes: string; truncated: boolean; version: string };
	  }
	| { kind: "apple_contacts_list"; contacts: AppleContactSummary[]; more: boolean }
	| {
			kind: "apple_contacts_read";
			contact: AppleContactSummary & { phones: string[]; emails: string[]; truncated: boolean; version?: string };
	  }
	| { kind: "apple_contacts_create" | "apple_contacts_update" | "apple_contacts_label"; contact: AppleContactSummary }
	| { kind: "apple_calendar_list"; events: AppleCalendarEvent[]; more: boolean }
	| {
			kind: "apple_calendar_read";
			event: AppleCalendarEvent & { notes?: string; location?: string; url?: string };
	  }
	| {
			kind: "apple_photos_list";
			photoOffset?: number;
			limited?: boolean;
			photos: {
				id: string;
				createdAt: string | null;
				width: number;
				height: number;
				latitude?: number;
				longitude?: number;
				accuracyMeters?: number;
				modifiedAt?: string;
				/** PhotoKit metadata, not an attribution of ownership or authorship. */
				traits?: (
					| "screenshot"
					| "live"
					| "panorama"
					| "depth"
					| "hdr"
					| "animation"
					| "burst"
					| "favorite"
					| "shared"
					| "synced"
				)[];
				/** Same page, within 30 min and 200 m of this anchor. A hint, not an event ID. */
				nearbyPhotoId?: string;
				sourceIdentity?: AppleSourceIdentity;
			}[];
			more: boolean;
	  }
	| {
			kind: "apple_photos_read";
			id: string;
			text: string;
			truncated?: boolean;
			labels?: string[];
			/** Which local copy the text came from: the original on the device, or the system thumbnail. */
			source?: "local" | "thumbnail";
	  }
	/** `view` asked for one photo's picture; carries the normalized copy, never the original. */
	| { kind: "apple_photos_image"; id: string; attachment: Attachment }
	| {
			kind: "apple_notes_list";
			notes: { id: string; title: string; modifiedAt: string | null; sourceIdentity?: AppleSourceIdentity }[];
			more: boolean;
	  }
	| {
			kind: "apple_notes_read";
			id: string;
			text: string;
			truncated?: boolean;
			attachments?: AppleNoteAttachment[];
			moreAttachments?: boolean;
			version?: string;
	  }
	| { kind: "apple_notes_create" | "apple_notes_append" | "apple_notes_replace"; id: string }
	| { kind: "apple_notes_attachment_read"; id: string; attachmentId: string; attachment: Attachment }
	| {
			kind: "apple_voice_memos_list";
			recordings: {
				id: string;
				title: string;
				createdAt: string | null;
				durationMs: number | null;
				sourceIdentity?: AppleSourceIdentity;
			}[];
			more: boolean;
	  }
	| { kind: "apple_voice_memos_read"; id: string; attachment: Attachment }
	| { kind: "apple_voice_memos_transcribe"; id: string; text: string };
