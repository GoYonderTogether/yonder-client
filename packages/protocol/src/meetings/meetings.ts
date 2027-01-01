import type { MeetingLiveNote, MeetingLiveSummary, MeetingLiveSummaryState } from "./live-sources.ts";

/** Long recordings are separate from short voice input; all media remains private. */
export type MeetingStatus =
	| "uploading"
	| "queued"
	| "transcribing"
	| "summarizing"
	| "delivering"
	| "completed"
	| "failed"
	| "unknown";
export type MeetingStage = "transcription" | "summary" | "delivery";
export type MeetingBatchState = "pending" | "processing" | "completed" | "failed" | "unknown";
export interface MeetingSegmentManifest {
	index: number;
	durationMs: number;
	byteLength: number;
}
export interface CreateMeetingRequest {
	clientRecordingId: string;
	conversationId: string;
	title: string;
	separateSpeakers?: boolean;
	/** Unix epoch milliseconds from the source recording. */
	startedAt: number;
	endedAt: number;
	state: "ended" | "interrupted";
	segments: MeetingSegmentManifest[];
}
export interface MeetingSegment extends MeetingSegmentManifest {
	uploaded: boolean;
}
export interface MeetingTranscriptBatch {
	index: number;
	firstSegment: number;
	lastSegment: number;
	startMs?: number;
	endMs?: number;
	state: MeetingBatchState;
	text: string | null;
	errorCode: string | null;
}
export interface MeetingPhoto {
	clientPhotoId: string;
	elapsedMs: number;
	byteLength: number;
}

/**
 * How far transcription has got, from the batches themselves: the owner, the Bot and the recording
 * card all read this one field, so a progress claim is never an impression.
 */
export interface MeetingProgress {
	/** Batches with a stored transcript. */
	completedBatches: number;
	totalBatches: number;
	/** Recognized duration over the recording's full duration, 0–100, rounded to a whole percent. */
	percent: number;
}
export interface MeetingSpeakerLabel {
	batch: string;
	number: string;
	name: string;
	memberId?: string;
	entityId?: string;
	self?: boolean;
}

export type MeetingAudienceRole = "attended" | "speaker" | "mentioned";
export interface MeetingAudiencePerson {
	name: string;
	entityId?: string;
	memberId?: string;
	roles: (MeetingAudienceRole | "invited")[];
	reason: MeetingAudienceRole | "invited" | "self" | "unknown" | "unverified" | "other_role";
	sentenceId?: string;
	batch?: string;
	number?: string;
	/** Number of fragments, never a headcount. */
	count?: number;
}

/** Owner-only evidence for review. Never a grant to deliver to the listed people. */
export interface MeetingAudience {
	revision: string;
	role: MeetingAudienceRole;
	canSend: false;
	selected: MeetingAudiencePerson[];
	pending: MeetingAudiencePerson[];
	excluded: MeetingAudiencePerson[];
	sentences: {
		sentenceId: string;
		batch: string;
		number: string;
		startMs: number;
		endMs: number;
		/** Owner override of this sentence only. Absent when the batch label applies. */
		label?: MeetingSpeakerLabel;
	}[];
	/** Prior overrides without a unique match in the current transcript. */
	detachedCount: number;
}

export interface MeetingRecord {
	/** Owner detail only. Both source recordings remain independently playable. */
	offlineMerge?: {
		state: "review" | "merged";
		pairId: string;
		originals: { id: string; title: string; startedAt: number; durationMs: number }[];
		mergedId?: string;
		/** Merged audio is available, but transcription has not been requested. */
		canTranscribe?: boolean;
	};
	/** Private labels for speakers in this recording. A label grants no access. */
	speakerLabels?: MeetingSpeakerLabel[];
	/** Owner detail only. Confirmed participants, without attributing transcript voices. */
	relatedPeople?: {
		id: string;
		name: string;
		entries: { id: string; date: string; title: string }[];
	}[];
	id: string;
	clientRecordingId: string;
	conversationId: string;
	title: string;
	/** The task conversation's current title; the source title above stays unchanged. */
	topic?: string;
	/** A separate short display brief, not the organized notes. */
	brief?: string | null;
	sourceState: "ended" | "interrupted";
	startedAt: number;
	endedAt: number;
	durationMs: number;
	uploadedDurationMs: number;
	status: MeetingStatus;
	segments: MeetingSegment[];
	/** Whether uploaded segments remain available from cloud storage. Local recordings are independent. */
	audioRetained?: boolean;
	/** Temporary playback is not a durable copy. Only a durable release receipt can release local originals. */
	mediaRetention?: "temporary" | "expired";
	mediaExpiresAt?: string;
	photos?: MeetingPhoto[];
	/** Only the recording owner can request playback URLs. */
	clips?: Array<{ id: string; elapsedMs: number; durationMs: number }>;
	notes?: MeetingLiveNote[];
	liveSummary?: MeetingLiveSummary;
	batches: MeetingTranscriptBatch[];
	/** Completed batches in source order; batch coverage remains authoritative. */
	transcript: string;
	/** Batch coverage, in batches and in recognized duration. */
	progress: MeetingProgress;
	summary: string | null;
	/**
	 * The two memory files this recording keeps, once the system has written them: its transcript
	 * under /sources/recordings and its write-up under /notes/meetings (PLAN.md 4.2-F). Absent while
	 * the recording has neither; a file the owner moved or archived reports its current path.
	 */
	memoryFiles?: { role: "transcript" | "minutes"; path: string }[];
	summaryRunId: string | null;
	resultMessageId: string | null;
	failedStage: MeetingStage | null;
	errorCode: string | null;
}
export interface RetryMeetingRequest {
	/** Required only for an unknown external result that may already have incurred cost. */
	confirmUnknown?: boolean;
}

export interface StartLiveMeetingRequest {
	/** This recorder stops on request and drains its local tail before finalizing. */
	supportsStopRequest?: boolean;
	transportMode?: "live" | "record";
	previewEnabled?: boolean;
	clientRecordingId: string;
	conversationId: string;
	title: string;
	startedAt: number;
}

export type LiveMeetingCaptureState = "recording" | "paused" | "interrupted";

export interface LiveMeetingProgress {
	serverAtMs?: number;
	/** Capture must stop, but the upload cursor remains open until finalize. */
	stopRequested?: boolean;
	captureConfirmedAt?: number;
	liveSummaryState?: MeetingLiveSummaryState;
	liveSummary?: MeetingLiveSummary;
	/** The final seal boundary when reading a source that may finish syncing after stop. */
	endedAt?: number;
	meetingId: string;
	nextSegmentIndex: number;
	committedThroughSegmentIndex: number;
	transcript: string;
	recording: boolean;
	previewEnabled?: boolean;
	previewTransport?: "stream";
	/** Only the server can verify that the primary track has never been submitted to cloud ASR. */
	cloudSpeakersAvailable?: boolean;
	captureState: LiveMeetingCaptureState | "ended";
	lastClientSeenAt: number;
	errorCode: string | null;
}

export interface FinalizeLiveMeetingRequest {
	endedAt: number;
	state: "ended" | "interrupted";
	segmentCount: number;
	photoCount?: number;
	/** Optional coarse place name from an authorized local source; never coordinates or an address. */
	locality?: string;
}
