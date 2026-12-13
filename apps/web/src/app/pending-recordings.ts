import type { CachedMessage } from "@yonder/ui-data";
import { createContext } from "react";
import type { MeetingRecording } from "../features/meetings/index.ts";

export const ListeningConversationContext = createContext<string | undefined>(undefined);

type RecordingSync = NonNullable<CachedMessage["recordingSync"]>;
export type RecordingConfirmation = "chatConfirmed" | "taskConfirmed";

export interface RecordingUpload {
	ownerId: string;
	meetingId: string | undefined;
	state: RecordingSync;
	chatConfirmed?: boolean;
	taskConfirmed?: boolean;
}

export interface PendingRecording {
	id: string;
	meetingId: string | undefined;
	ownerId: string;
	conversationId: string;
	title: string;
	startedAt: number;
	endedAt: number;
	durationMs: number;
	state: RecordingSync;
	chatConfirmed?: boolean | undefined;
	taskConfirmed?: boolean | undefined;
}

export const PendingRecordingsContext = createContext<{
	recordings: readonly PendingRecording[];
	confirm: (surface: RecordingConfirmation, meetingIds: readonly string[]) => void;
}>({ recordings: [], confirm: () => {} });

export function submittedRecordingKey(ownerId: string, id: string) {
	return `meeting-live-submitted.${ownerId}.${id}`;
}

export function pendingRecordings(
	ownerId: string | null,
	recordings: readonly MeetingRecording[],
	uploads: ReadonlyMap<string, RecordingUpload>,
	wasSubmitted: (id: string) => boolean,
): PendingRecording[] {
	return recordings.flatMap((recording) => {
		const { id, conversationId, title, startedAt, endedAt, durationMs } = recording;
		if (
			!ownerId ||
			recording.ownerId !== ownerId ||
			!conversationId ||
			!recording.transportMode ||
			recording.backup ||
			endedAt === null
		)
			return [];
		const upload = uploads.get(id);
		const tracked = upload?.ownerId === ownerId ? upload : undefined;
		if (recording.state !== "ended" || (!recording.segments.length && !tracked) || (!tracked && wasSubmitted(id)))
			return [];
		return [
			{
				id,
				meetingId: tracked?.meetingId,
				ownerId,
				conversationId,
				title,
				startedAt,
				endedAt,
				durationMs,
				state: tracked?.state ?? "queued",
				chatConfirmed: tracked?.chatConfirmed,
				taskConfirmed: tracked?.taskConfirmed,
			},
		];
	});
}

export function withPendingRecordings(
	messages: CachedMessage[] | undefined,
	pending: readonly PendingRecording[],
	conversationId: string | null,
	ownerId: string | undefined,
): CachedMessage[] | undefined {
	const present = new Set(messages?.flatMap((message) => (message.meeting ? [message.meeting.id] : [])));
	const waiting = pending.filter(
		(recording) =>
			!recording.chatConfirmed &&
			recording.ownerId === ownerId &&
			recording.conversationId === conversationId &&
			(!recording.meetingId || !present.has(recording.meetingId)),
	);
	if (!waiting.length) return messages;
	const drafts = waiting.map((recording): CachedMessage => {
		const { id, meetingId, ownerId, conversationId, title, startedAt, endedAt, durationMs, state } = recording;
		return {
			id: `temp_recording:${id}`,
			conversationId,
			senderId: ownerId,
			senderKind: "person",
			type: "text",
			body: null,
			attachments: [],
			replyToId: null,
			createdAt: new Date(endedAt).toISOString(),
			editedAt: null,
			streaming: false,
			version: 0,
			pending: true,
			recordingSync: state,
			meeting: { id: meetingId ?? id, title, startedAt, endedAt, durationMs },
		};
	});
	return [...(messages ?? []), ...drafts].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
