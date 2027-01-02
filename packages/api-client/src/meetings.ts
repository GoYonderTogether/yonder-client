import type {
	AddLiveMeetingNoteRequest,
	CommitLiveMeetingClipRequest,
	CommitLiveMeetingClipResponse,
	CreateMeetingRequest,
	FinalizeLiveMeetingRequest,
	JoinLiveMeetingSourceRequest,
	JoinLiveMeetingSourceResponse,
	LiveMeetingCaptureState,
	LiveMeetingProgress,
	MeetingAudience,
	MeetingLiveCurrentResponse,
	MeetingLiveNote,
	MeetingRecord,
	RetryMeetingRequest,
	SendMessageResponse,
	SetLiveMeetingStateRequest,
	SetLiveMeetingStateResponse,
	SignLiveMeetingClipRequest,
	SignLiveMeetingClipResponse,
	StartLiveMeetingRequest,
	UpdateLiveMeetingSourceRequest,
	UpdateLiveMeetingSourceResponse,
} from "@yonder/protocol";
import type { ApiClient } from "./client.ts";

export type MeetingReceipt = Pick<
	MeetingRecord,
	| "id"
	| "clientRecordingId"
	| "conversationId"
	| "sourceState"
	| "startedAt"
	| "endedAt"
	| "durationMs"
	| "uploadedDurationMs"
	| "audioRetained"
	| "mediaRetention"
	| "status"
	| "segments"
>;
export const MEETING_RECEIPT_BATCH_SIZE = 24;

export function isClientRecordingId(id: unknown): id is string {
	return typeof id === "string" && /^[-a-zA-Z0-9_]{1,128}$/.test(id);
}

type BackgroundUpload = { background: true };

export function meetingEndpoints(client: ApiClient) {
	return {
		forwardMinutes(
			meetingId: string,
			body: { conversationId: string; clientNonce: string },
		): Promise<SendMessageResponse> {
			return client.request(`/v1/meetings/${encodeURIComponent(meetingId)}/forward`, {
				body,
				idempotencyKey: body.clientNonce,
			});
		},
		/** The account's recording in progress, so any other device can offer to join it (DESIGN 4.2). */
		currentLiveMeeting(signal?: AbortSignal): Promise<MeetingLiveCurrentResponse> {
			return client.request("/v1/meetings/live/current", { ...(signal ? { signal } : {}) });
		},
		joinLiveMeetingSource(
			id: string,
			body: JoinLiveMeetingSourceRequest,
			signal?: AbortSignal,
		): Promise<JoinLiveMeetingSourceResponse> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/live/sources`, {
				body,
				...(signal ? { signal } : {}),
			});
		},
		updateLiveMeetingSource(
			id: string,
			sourceId: string,
			body: UpdateLiveMeetingSourceRequest,
			signal?: AbortSignal,
		): Promise<UpdateLiveMeetingSourceResponse> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/live/sources/${encodeURIComponent(sourceId)}`, {
				method: "PATCH",
				body,
				...(signal ? { signal } : {}),
			});
		},
		setLiveMeetingState(id: string, body: SetLiveMeetingStateRequest): Promise<SetLiveMeetingStateResponse> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/live/state`, { body });
		},
		addLiveMeetingNote(id: string, body: AddLiveMeetingNoteRequest): Promise<MeetingLiveNote> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/live/notes`, { body });
		},
		/** Sign a direct-to-object-storage upload for one clip of this source (DESIGN 4.3). */
		signLiveMeetingClip(
			id: string,
			body: SignLiveMeetingClipRequest,
			signal?: AbortSignal,
		): Promise<SignLiveMeetingClipResponse> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/live/clips`, {
				body,
				...(signal ? { signal } : {}),
			});
		},
		/** Confirm an uploaded clip so it lands on the recording's timeline. */
		commitLiveMeetingClip(
			id: string,
			clipId: string,
			body: CommitLiveMeetingClipRequest,
			signal?: AbortSignal,
		): Promise<CommitLiveMeetingClipResponse> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/live/clips/${encodeURIComponent(clipId)}/commit`, {
				body,
				...(signal ? { signal } : {}),
			});
		},
		startLiveMeeting(body: StartLiveMeetingRequest, signal: AbortSignal): Promise<LiveMeetingProgress> {
			return client.request("/v1/meetings/live", { body, signal, idempotencyKey: body.clientRecordingId });
		},
		liveMeeting(id: string, signal: AbortSignal, sourceId?: string): Promise<LiveMeetingProgress> {
			return client.request(
				`/v1/meetings/${encodeURIComponent(id)}/live${sourceId === undefined ? "" : `?source=${encodeURIComponent(sourceId)}`}`,
				{ signal },
			);
		},
		saveDeviceCaption(
			id: string,
			body: { recordingId: string; startMs: number; endMs: number; text: string },
			signal: AbortSignal,
		): Promise<{ durableThroughMs: number }> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/live/captions`, { body, signal });
		},
		checkpointLiveMeeting(
			id: string,
			captureState: LiveMeetingCaptureState,
			signal: AbortSignal,
			previewEnabled?: boolean,
		): Promise<LiveMeetingProgress> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/live/cursor`, {
				body: { captureState, ...(previewEnabled !== undefined ? { previewEnabled } : {}) },
				signal,
			});
		},
		uploadLiveMeetingSegment(
			id: string,
			index: number,
			bytes: Blob,
			signal: AbortSignal,
			delivery?: { sourceId: string; capturedAtMs?: number; background?: never } | BackgroundUpload,
		): Promise<LiveMeetingProgress> {
			const backup = delivery?.background ? undefined : delivery;
			const source = backup
				? `?source=${encodeURIComponent(backup.sourceId)}${backup.capturedAtMs === undefined ? "" : `&capturedAtMs=${backup.capturedAtMs}`}`
				: "";
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/live/segments/${index}${source}`, {
				raw: { bytes, contentType: "audio/wav", background: delivery?.background === true },
				signal,
			});
		},
		uploadMeetingLivePhoto(
			id: string,
			photoId: string,
			elapsedMs: number,
			image: Blob,
			signal: AbortSignal,
			delivery?: string | BackgroundUpload,
		): Promise<unknown> {
			const source = typeof delivery === "string" ? `&source=${encodeURIComponent(delivery)}` : "";
			return client.request(
				`/v1/meetings/${encodeURIComponent(id)}/live/photos/${encodeURIComponent(photoId)}?elapsedMs=${elapsedMs}${source}`,
				{
					raw: {
						bytes: image,
						contentType: "image/jpeg",
						background: typeof delivery === "object" && delivery.background,
					},
					signal,
				},
			);
		},
		finalizeLiveMeeting(id: string, body: FinalizeLiveMeetingRequest, signal: AbortSignal): Promise<MeetingRecord> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/live/finalize`, { body, signal });
		},
		createMeeting(body: CreateMeetingRequest, signal?: AbortSignal): Promise<MeetingRecord> {
			return client.request("/v1/meetings", {
				body,
				idempotencyKey: body.clientRecordingId,
				...(signal ? { signal } : {}),
			});
		},
		meetings(conversationId: string): Promise<{ items: MeetingRecord[] }> {
			return client.request(`/v1/meetings?conversationId=${encodeURIComponent(conversationId)}`);
		},
		meetingReceipts(
			conversationId: string,
			clientRecordingIds: readonly string[],
			signal: AbortSignal,
			purpose?: "release",
		): Promise<{ items: MeetingReceipt[] }> {
			if (
				!clientRecordingIds.length ||
				clientRecordingIds.length > MEETING_RECEIPT_BATCH_SIZE ||
				!clientRecordingIds.every(isClientRecordingId)
			)
				throw new RangeError("Expected a bounded batch of valid client recording IDs");
			const filter = clientRecordingIds.map((id) => `&clientRecordingId=${encodeURIComponent(id)}`).join("");
			const scope = purpose === "release" ? "&purpose=release" : "";
			return client.request(
				`/v1/meetings?conversationId=${encodeURIComponent(conversationId)}&view=receipt${scope}${filter}`,
				{ signal },
			);
		},
		setMeetingSpeaker(
			id: string,
			body: NonNullable<MeetingRecord["speakerLabels"]>[number],
		): Promise<{ speakerLabels: NonNullable<MeetingRecord["speakerLabels"]> }> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/speaker`, { method: "PATCH", body });
		},
		meeting(id: string): Promise<MeetingRecord> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}`);
		},
		meetingAudience(id: string, role?: string): Promise<MeetingAudience> {
			const search = role ? `?role=${encodeURIComponent(role)}` : "";
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/audience${search}`);
		},
		resolveOfflineMerge(
			id: string,
			body: { pairId: string; action: "merge" | "dismiss" | "undo" },
		): Promise<{ ok: true; mergedId?: string }> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/offline-merge`, { body });
		},
		meetingPersonEntries(
			id: string,
			personId: string,
			offset: number,
		): Promise<{ items: NonNullable<MeetingRecord["relatedPeople"]>[number]["entries"] }> {
			return client.request(
				`/v1/meetings/${encodeURIComponent(id)}/people/${encodeURIComponent(personId)}?offset=${offset}`,
			);
		},
		uploadMeetingSegment(
			id: string,
			index: number,
			bytes: Blob,
			signal?: AbortSignal,
			delivery?: BackgroundUpload,
		): Promise<MeetingRecord> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/segments/${index}`, {
				raw: { bytes, contentType: "audio/wav", background: delivery?.background === true },
				...(signal ? { signal } : {}),
			});
		},
		processMeeting(id: string, signal?: AbortSignal): Promise<MeetingRecord> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/process`, {
				body: {},
				...(signal ? { signal } : {}),
			});
		},
		retryMeeting(id: string, body: RetryMeetingRequest = {}): Promise<MeetingRecord> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/retry`, { body });
		},
		meetingAudio(id: string, index: number, signal?: AbortSignal): Promise<Blob> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/segments/${index}/content`, {
				responseType: "blob",
				...(signal ? { signal } : {}),
			});
		},
		meetingAudioDownload(id: string, index: number, signal: AbortSignal): Promise<{ url: string | null }> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/segments/${index}/download`, { signal });
		},
		meetingPhoto(id: string, photoId: string, signal?: AbortSignal): Promise<Blob> {
			return client.request(
				`/v1/meetings/${encodeURIComponent(id)}/live/photos/${encodeURIComponent(photoId)}/content`,
				{ responseType: "blob", ...(signal ? { signal } : {}) },
			);
		},
		meetingPhotoDownload(id: string, photoId: string, variant: "thumb" | "original"): Promise<{ url: string | null }> {
			return client.request(
				`/v1/meetings/${encodeURIComponent(id)}/live/photos/${encodeURIComponent(photoId)}/download?variant=${variant}`,
			);
		},
		recordingClipDownload(id: string, clipId: string): Promise<{ url: string }> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}/live/clips/${encodeURIComponent(clipId)}/download`);
		},
		removeRecordingMedia(id: string, kind: "photo" | "clip", mediaId: string): Promise<{ ok: true }> {
			return client.request(
				`/v1/meetings/${encodeURIComponent(id)}/live/media/${kind}/${encodeURIComponent(mediaId)}`,
				{ method: "DELETE" },
			);
		},
		deleteMeeting(id: string): Promise<{ ok: true }> {
			return client.request(`/v1/meetings/${encodeURIComponent(id)}`, { method: "DELETE" });
		},
	};
}
