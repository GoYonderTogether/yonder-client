/**
 * A recording belongs to the account, not to one device (DESIGN 4.1). Every device that joins is a
 * source with a role; one recording has at most one `primary_audio`, and only the user's taps change
 * a role. Times on the timeline are server times: a device measures its clock offset when it joins
 * and every photo, clip and chat line is placed by `serverAtMs`.
 */
export type MeetingSourceRole = "primary_audio" | "backup_audio" | "separate_audio" | "camera" | "viewer";
export type MeetingSourceKind = "mic" | "system_audio";

export interface MeetingLiveSource {
	id: string;
	deviceId: string;
	deviceName: string;
	role: MeetingSourceRole;
	sourceKind?: MeetingSourceKind;
	/** Server time the device joined, epoch ms. */
	joinedAt: number;
	/** Server time it left, or null while it is still in the recording. */
	leftAt: number | null;
	/** Device clock minus server clock, from the shortest of three round trips. */
	clockOffsetMs: number;
}

/** A video clip uploaded straight to object storage; the server only signed the upload. */
export interface MeetingLiveClip {
	id: string;
	sourceId: string;
	/** Server time the clip started, epoch ms. */
	serverAtMs: number;
	durationMs: number;
	objectKey: string;
	byteLength: number;
}

/** A photo taken during the recording, placed by server time whatever device took it. */
export interface MeetingLivePhotoItem {
	id: string;
	sourceId: string;
	/** Server time the shutter fired, epoch ms. */
	serverAtMs: number;
	byteLength: number;
}

export type MeetingLiveCaptureState = "recording" | "paused" | "ended";

export interface MeetingLiveChapter {
	title: string;
	body: string;
}
export type MeetingLiveSummaryState = "disabled" | "waiting" | "updating" | "ready" | "failed";

/** Draft generated from confirmed speech up to this position, measured from recording start. */
export interface MeetingLiveSummary extends MeetingLiveChapter {
	/** Stable, append-only chapters; top-level title and body are the current topic. */
	chapters?: MeetingLiveChapter[];
	/** Changed paragraphs in the latest accepted update. Chapter indices are stable; null means the rolling section. */
	changed?: { chapter: number | null; paragraph: number }[];
	throughMs: number;
}

/** Everything the joining device and the panel need about a recording in progress. */
export interface MeetingLiveCurrent extends SetLiveMeetingStateResponse {
	serverAtMs?: number;
	liveSummaryState?: MeetingLiveSummaryState;
	liveSummary?: MeetingLiveSummary;
	meetingId: string;
	clientRecordingId?: string;
	conversationId: string;
	title: string;
	/** Server time the recording started, epoch ms; every other time is measured from it. */
	startedAtMs: number;
	sources: MeetingLiveSource[];
	photos: MeetingLivePhotoItem[];
	clips: MeetingLiveClip[];
	notes?: MeetingLiveNote[];
	/** The stored transcript format, all sources in time order; read through `parseMeetingTranscript`. */
	transcript: string;
	/** Up to 64 recent finalized captions included in this transcript, oldest first. */
	recentCaptionIds?: string[];
	/** Recent in-flight hypotheses, held in the joined device's realtime cache. */
	captions?: MeetingLiveCaptionChanged[];
}

/** `GET /v1/meetings/live/current`: the account's recording in progress, for any device. */
export interface MeetingLiveCurrentResponse {
	live: MeetingLiveCurrent | null;
}

/** `POST /v1/meetings/:id/live/sources`: join, and take the clock reading used for the offset. */
export interface JoinLiveMeetingSourceRequest {
	deviceId: string;
	deviceName: string;
	role: MeetingSourceRole;
	sourceKind?: MeetingSourceKind;
	/** The device's clock at the request, so the reply's server time measures the offset. */
	clientAtMs: number;
}

export interface JoinLiveMeetingSourceResponse {
	sourceId: string;
	/** Server time at the reply; the device sends this three times and keeps the closest. */
	serverAtMs: number;
	sources: MeetingLiveSource[];
}

/** `PATCH /v1/meetings/:id/live/sources/:sourceId`: change role, or leave. */
export interface UpdateLiveMeetingSourceRequest {
	role?: MeetingSourceRole;
	leave?: boolean;
	/** Device clock minus server clock, measured on join; the server keeps it for timeline placement. */
	clockOffsetMs?: number;
}

export interface UpdateLiveMeetingSourceResponse {
	sources: MeetingLiveSource[];
}

/** `POST /v1/meetings/:id/live/state`: pause, resume or end from any source. */
export interface SetLiveMeetingStateRequest {
	state: MeetingLiveCaptureState;
	sourceId?: string;
}

export interface SetLiveMeetingStateResponse {
	captureState: MeetingLiveCaptureState;
	captureInterrupted?: boolean;
	/** Server time of the latest explicit recorder checkpoint, independent of upload progress. */
	captureConfirmedAt?: number;
	stopRequested?: boolean;
	pausedBy: string | null;
	endedBy: string | null;
}

/** A message sent while a recording runs carries where it belongs on that recording's timeline. */
export interface InRecordingMessageRef {
	meetingId: string;
	/** Server time of the message, epoch ms. */
	serverAtMs: number;
	/** How much of the transcript the Bot had seen when it answered. */
	transcriptThroughMs: number;
}

/** Events sent over the existing realtime channel (DESIGN 4.2). */
export interface MeetingLiveStateChanged extends SetLiveMeetingStateResponse {
	meetingId: string;
}

export interface MeetingLiveSourcesChanged {
	meetingId: string;
	sources: MeetingLiveSource[];
}

export interface MeetingLiveNote {
	id: string;
	sourceId: string;
	serverAtMs: number;
	text: string;
}

export interface AddLiveMeetingNoteRequest {
	clientNoteId: string;
	/** Owner opts into billed cloud diarization for this recording only if the local transcript is unlabelled. */
	cloudSpeakers?: true;
	/** Empty text is required for a correction, so older services reject it instead of just adding a note. */
	speakerCorrection?: { startMs: number; endMs: number; previous: number; speaker: number; expectedText: string };
	text: string;
}

/** A new photo, video clip, note or transcript segment on a running recording. */
export type MeetingLiveItem =
	| ({ kind: "photo" } & MeetingLivePhotoItem)
	| { kind: "clip"; clip: MeetingLiveClip }
	| { kind: "note"; note: MeetingLiveNote }
	| {
			kind: "transcript";
			sourceId: string;
			/** Opaque server ID for this source, stream and sentence, independent of timing and text. */
			captionId?: string;
			startMs: number;
			endMs: number;
			text: string;
	  };

export interface MeetingLiveItemAdded {
	meetingId: string;
	item: MeetingLiveItem;
}

export interface MeetingLiveCaptionChanged {
	meetingId: string;
	sourceId: string;
	streamId: string;
	sentenceId: number;
	text: string;
	startMs?: number;
	endMs?: number;
	final: boolean;
}

/** `POST /v1/meetings/:id/live/clips`: sign a direct upload for this source. */
export interface SignLiveMeetingClipRequest {
	sourceId: string;
	contentType: string;
}

export interface SignLiveMeetingClipResponse {
	clipId: string;
	uploadUrl: string;
	objectKey: string;
	headers: Record<string, string>;
}

/** `POST /v1/meetings/:id/live/clips/:clipId/commit`: confirm the uploaded clip. */
export interface CommitLiveMeetingClipRequest {
	serverAtMs: number;
	durationMs: number;
	byteLength: number;
}

export type CommitLiveMeetingClipResponse = MeetingLiveClip;
