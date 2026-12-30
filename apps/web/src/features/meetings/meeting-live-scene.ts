import type {
	MeetingLiveClip,
	MeetingLiveCurrent,
	MeetingLiveItem,
	MeetingLivePhotoItem,
	MeetingSourceRole,
	Message,
} from "@yonder/protocol";
import { ApiError, type Endpoints, keys, NetworkError, useApi, useData, useDataQueryClient } from "@yonder/ui-data";
import { type RefObject, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ClipInfo } from "../../app/use-meeting-screen-capture.ts";
import { isForeground, subscribeForeground } from "../../lib/foreground.ts";
import { listMeetingPhotos, removeLocalPhoto } from "../../lib/meeting-photos.ts";
import { type LiveTimelineItem, liveTranscriptEntries } from "./live-transcript.ts";

export async function removeRecordingMedia(
	api: Endpoints,
	client: ReturnType<typeof useDataQueryClient>,
	meetingId: string | undefined,
	kind: "photo" | "clip",
	mediaId: string,
	local?: { ownerId: string; recordingId: string },
) {
	const scene = client.getQueryData<MeetingLiveCurrent | null>(keys.meetings.liveScene());
	const localPhoto =
		kind === "photo" &&
		local &&
		(await listMeetingPhotos(local.ownerId, local.recordingId)).some((p) => p.id === mediaId);
	const synced = scene?.meetingId === meetingId && scene?.photos?.some((p) => p.id === mediaId);
	if (!localPhoto || synced) {
		if (!meetingId) throw new Error("missing_live_meeting");
		await api.removeRecordingMedia(meetingId, kind, mediaId);
	}
	if (localPhoto && local) await removeLocalPhoto(local.ownerId, local.recordingId, mediaId);
	if (meetingId)
		client.setQueryData<MeetingLiveCurrent | null>(keys.meetings.liveScene(), (current) => {
			if (current?.meetingId !== meetingId) return current;
			return kind === "photo"
				? { ...current, photos: (current.photos ?? []).filter((p) => p.id !== mediaId) }
				: { ...current, clips: (current.clips ?? []).filter((c) => c.id !== mediaId) };
		});
}

const REFRESH_MS = 2000;
const SCENE_CHECK_MS = 60_000;
const OPEN_SCENE_CHECK_MS = 5000;

function refreshScene(previous: MeetingLiveCurrent | null | undefined, next: MeetingLiveCurrent | null) {
	if (!next || previous?.meetingId !== next.meetingId) return next;
	const keepSummary = previous.liveSummary && previous.liveSummary.throughMs > (next.liveSummary?.throughMs ?? -1);
	const notes = new Map([...(previous.notes ?? []), ...(next.notes ?? [])].map((note) => [note.id, note]));
	return {
		...next,
		...(keepSummary && previous.liveSummary ? { liveSummary: previous.liveSummary } : {}),
		...(previous.captions && next.captureState === "recording" ? { captions: previous.captions } : {}),
		notes: [...notes.values()].sort((a, b) => a.serverAtMs - b.serverAtMs),
	};
}

/**
 * The account's recording in progress, wherever it started, read from
 * `GET /v1/meetings/live/current` (DESIGN 4.2). The cache is the source of truth: this hook reads it
 * and listens for the realtime recording state. Events patch a known scene in place. A state event
 * for a new recording reads its full scene immediately. A 2 s poll covers socket outages, and an
 * occasional read expires abandoned scenes.
 */
export function useMeetingLiveScene(
	accountId: string | undefined,
	beforeStart?: RefObject<(() => Promise<void>) | null>,
	observing = false,
) {
	const api = useApi();
	const queryClient = useDataQueryClient();
	const { realtime } = useData();
	const socketStatus = useSyncExternalStore(
		realtime.subscribe,
		() => realtime.status,
		() => "idle",
	);
	const [scene, setScene] = useState<MeetingLiveCurrent | null>(null);
	const owner = useRef(accountId);
	const pending = useRef<Promise<void> | null>(null);
	// An end is final for this recording, including across socket reconnects.
	const ended = useRef(new Set<string>());
	// One stable key for the account, which the realtime writers patch; memoized so the effects below
	// do not re-run on every render.
	const cacheKey = useMemo(() => keys.meetings.liveScene(), []);

	useEffect(() => {
		if (!accountId || owner.current !== accountId) {
			owner.current = accountId;
			ended.current.clear();
			queryClient.setQueryData<MeetingLiveCurrent | null>(cacheKey, null);
			if (!accountId) return;
		}
		if (socketStatus !== "open") {
			queryClient.setQueryData<MeetingLiveCurrent | null>(cacheKey, (previous) =>
				previous?.captions?.length ? { ...previous, captions: [] } : previous,
			);
		}
		const controller = new AbortController();
		let revision = 0;
		let stateChangedDuring = 0;
		let needsRetry = false;
		async function readCurrent(request: number) {
			try {
				const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
				const initial = queryClient.getQueryData<MeetingLiveCurrent | null>(cacheKey);
				const body = await api.currentLiveMeeting(signal);
				if (signal.aborted || request !== revision) return;
				needsRetry = false;
				const next = body?.live ?? null;
				if (next && ended.current.has(next.meetingId)) return;
				queryClient.setQueryData<MeetingLiveCurrent | null>(cacheKey, (previous) => {
					if (!previous || initial?.meetingId !== previous.meetingId) return refreshScene(previous, next);
					if (!next) return request === stateChangedDuring ? previous : null;
					if (next.meetingId !== previous.meetingId) return next;
					// A snapshot can contain a newer draft but predate a source joining,
					// a pause or a sentence received over the socket while it was in flight.
					return refreshScene(previous, {
						...next,
						...(request === stateChangedDuring
							? {
									captureState: previous.captureState,
									pausedBy: previous.pausedBy,
									captureInterrupted: previous.captureInterrupted ?? false,
									...(previous.captureConfirmedAt !== undefined
										? { captureConfirmedAt: previous.captureConfirmedAt }
										: {}),
									...(previous.serverAtMs !== undefined ? { serverAtMs: previous.serverAtMs } : {}),
								}
							: {}),
						sources: initial.sources !== previous.sources ? previous.sources : next.sources,
						...(initial.transcript !== previous.transcript
							? { transcript: previous.transcript, recentCaptionIds: previous.recentCaptionIds ?? [] }
							: {}),
						photos: initial.photos !== previous.photos ? previous.photos : next.photos,
						clips: initial.clips !== previous.clips ? previous.clips : next.clips,
					});
				});
			} catch {
				// Keep the last scene; the next refresh tries again.
				if (request === revision) needsRetry = true;
			}
		}
		function refresh() {
			const request = ++revision;
			pending.current = readCurrent(request).finally(() => {
				if (!controller.signal.aborted && request === revision) pending.current = null;
			});
		}
		// A tap can race a missed start, a socket reconnect or a foreground refresh.
		// Check the cache after the newest lookup, with a short limit for offline capture.
		if (beforeStart)
			beforeStart.current = async () => {
				refresh();
				while (pending.current) await pending.current;
			};
		const unsubscribe = realtime.subscribeEvents((event) => {
			if (event.type !== "meeting.live.state") return;
			if (event.captureState === "ended") {
				ended.current.add(event.meetingId);
				return;
			}
			if (ended.current.has(event.meetingId)) return;
			if (queryClient.getQueryData<MeetingLiveCurrent | null>(cacheKey)?.meetingId === event.meetingId)
				stateChangedDuring = revision;
			else refresh();
		});
		// Visibility, focus and the native resume signal can arrive together. Only
		// coalesce that burst: a stalled response must not block a later return.
		let foregroundQueued = false;
		const unsubscribeForeground = subscribeForeground(() => {
			if (!isForeground() || foregroundQueued) return;
			foregroundQueued = true;
			queueMicrotask(() => {
				foregroundQueued = false;
			});
			refresh();
		});
		refresh();
		window.addEventListener("online", refresh);
		const timer = setInterval(
			() => {
				// Slow networks may take longer than the poll period. A poll must not
				// supersede a response that has not arrived yet.
				// Draft updates do not have a socket event. Only the open remote panel
				// needs a fast refresh. A known empty scene waits for a start or resume.
				const current = queryClient.getQueryData<MeetingLiveCurrent | null>(cacheKey);
				if (!pending.current && (current || needsRetry) && navigator.onLine && !document.hidden) refresh();
			},
			socketStatus !== "open" ? REFRESH_MS : observing ? OPEN_SCENE_CHECK_MS : SCENE_CHECK_MS,
		);
		return () => {
			if (beforeStart) beforeStart.current = null;
			pending.current = null;
			window.removeEventListener("online", refresh);
			unsubscribe();
			unsubscribeForeground();
			controller.abort();
			clearInterval(timer);
		};
	}, [accountId, socketStatus, api, queryClient, cacheKey, realtime, beforeStart, observing]);

	// Mirror the cache into render state; the realtime writers update this key directly.
	useEffect(() => {
		const read = () => {
			const current = queryClient.getQueryData<MeetingLiveCurrent | null>(cacheKey) ?? null;
			setScene((previous) => (previous === current ? previous : current));
		};
		read();
		const sameKey = (value: readonly unknown[]) =>
			value.length === cacheKey.length && value.every((part, index) => part === cacheKey[index]);
		return queryClient.getQueryCache().subscribe((event) => {
			if (sameKey(event.query.queryKey)) read();
		});
	}, [queryClient, cacheKey]);

	return owner.current === accountId ? scene : null;
}

/**
 * Join, change role or leave a running recording (DESIGN 4.2). The device measures its offset with
 * three round trips and keeps the closest; role changes are the person's own taps only, never
 * automatic, so no microphone is opened without one.
 */
export function useLiveSource(meetingId: string | undefined) {
	const api = useApi();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string>();
	const [sourceId, setSourceId] = useState<string>();
	/** Device clock minus server clock from the fastest of the three join round trips; 0 until joined. */
	const [clockOffsetMs, setClockOffsetMs] = useState(0);
	const joining = useRef(false);

	async function join(role: MeetingSourceRole) {
		if (!meetingId || joining.current) return undefined;
		joining.current = true;
		setBusy(true);
		setError(undefined);
		try {
			const deviceId = deviceIdentity();
			// Three round trips; the fastest one is least skewed by network delay, so its offset is the
			// one the recording is placed by (DESIGN 4.1). Each reply's server time is taken halfway
			// through its round trip.
			let best = { sourceId: "", serverAtMs: 0, clientMid: 0, roundTrip: Number.POSITIVE_INFINITY };
			let actualRole: MeetingSourceRole | undefined;
			for (let attempt = 0; attempt < 3; attempt++) {
				const clientAtMs = Date.now();
				const body = await api.joinLiveMeetingSource(meetingId, {
					deviceId,
					deviceName: deviceShortName(),
					role,
					clientAtMs,
				});
				const roundTrip = Date.now() - clientAtMs;
				actualRole = body.sources.find((source) => source.id === body.sourceId)?.role;
				setSourceId(body.sourceId);
				if (roundTrip < best.roundTrip)
					best = {
						sourceId: body.sourceId,
						serverAtMs: body.serverAtMs,
						clientMid: clientAtMs + roundTrip / 2,
						roundTrip,
					};
			}
			// Device clock minus server clock. Stored nowhere by this hook: it is sent on the source PATCH.
			const offset = Math.round(best.clientMid - best.serverAtMs);
			setClockOffsetMs(offset);
			await api.updateLiveMeetingSource(meetingId, best.sourceId, { clockOffsetMs: offset });
			return { ...best, role: actualRole, clockOffsetMs: offset };
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
			return undefined;
		} finally {
			joining.current = false;
			setBusy(false);
		}
	}

	return { join, busy, error, sourceId, clockOffsetMs };
}

// A retry of a photo, PUT or commit always uses the same media id and bytes.
export async function retryMeetingMedia<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
	for (let attempt = 0; ; attempt++) {
		signal?.throwIfAborted();
		try {
			return await work();
		} catch (error) {
			const transient =
				error instanceof NetworkError ||
				error instanceof TypeError ||
				(error instanceof DOMException && error.name === "TimeoutError") ||
				(error instanceof ApiError && (error.status >= 500 || error.status === 408 || error.status === 429));
			if (!transient || attempt >= 2 || signal?.aborted) throw error;
			await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** attempt));
		}
	}
}

/**
 * Upload one camera clip to a running recording (DESIGN 4.3): sign a direct object-storage upload,
 * PUT the bytes straight to it with the signed headers, then commit so it lands on the timeline by
 * server time. The bytes go to the storage host, never the server's own uplink. `serverAtMs` is the
 * clip's start on the recording's server clock (the device clock plus the offset measured on join);
 * no application-level duration cap — the size is bounded only by the single PUT the storage accepts.
 */
export async function uploadLiveClip({
	progress,
	api,
	meetingId,
	sourceId,
	blob,
	contentType,
	serverAtMs,
	durationMs,
}: {
	progress?: ClipInfo;
	api: Endpoints;
	meetingId: string;
	sourceId: string;
	blob: Blob;
	contentType: string;
	/** The clip's start on the recording's server clock, epoch ms. */
	serverAtMs: number;
	durationMs: number;
}): Promise<MeetingLiveClip> {
	const mime = contentType.split(";")[0]?.trim().toLowerCase();
	if (!mime?.startsWith("video/") || !blob.size) throw new Error("invalid_clip");
	let receipt = progress?.receipt;
	if (!receipt) {
		const sign = await retryMeetingMedia(() =>
			api.signLiveMeetingClip(meetingId, { sourceId, contentType: mime }, AbortSignal.timeout(15000)),
		);
		await retryMeetingMedia(async () => {
			const upload = await fetch(sign.uploadUrl, {
				method: "PUT",
				headers: sign.headers,
				body: blob,
				credentials: "omit",
				redirect: "error",
				referrerPolicy: "no-referrer",
				signal: AbortSignal.timeout(Math.max(30000, Math.ceil(blob.size / 1024) * 10)),
			});
			if (!upload.ok)
				throw new ApiError({ code: "upstream_unavailable", status: upload.status, message: "clip upload failed" });
		});
		receipt = { clipId: sign.clipId, serverAtMs: Math.round(serverAtMs) };
		await progress?.onUploaded?.(receipt);
	}
	const { clipId } = receipt;
	const details = {
		serverAtMs: receipt.serverAtMs,
		durationMs: Math.max(1, Math.round(durationMs)),
		byteLength: blob.size,
	};
	return retryMeetingMedia(() => api.commitLiveMeetingClip(meetingId, clipId, details, AbortSignal.timeout(15000)));
}

/** The same installation id the account already binds this device to, an honest "device identity". */
export function deviceIdentity() {
	if (typeof localStorage === "undefined") return "web";
	// The data layer stores preferences under `yonder.` (packages/ui/data/src/storage); the installation
	// id is one of them and is the same identity the account already bound this device to.
	return localStorage.getItem("yonder.installation-id") || "web";
}

/** The name a device shows on its own dots: the platform family, never an invented person. */
export function deviceShortName() {
	if (typeof navigator === "undefined") return "网页";
	return /iPhone|iPad|iPod/i.test(navigator.userAgent)
		? "iPhone"
		: /Android/i.test(navigator.userAgent)
			? "Android"
			: /Macintosh|Mac OS X/i.test(navigator.userAgent)
				? "Mac"
				: "网页";
}

/** A scene photo's bytes, fetched once per id; a photo shows when its bytes are here. */
export function useScenePhotos(
	meetingId: string | undefined,
	photos: readonly MeetingLivePhotoItem[] | undefined,
	local?: ReadonlyMap<string, Blob>,
) {
	const api = useApi();
	const [loaded, setLoaded] = useState<{ id: string; blobs: Map<string, Blob> }>();
	// Polling replaces the photo array even when its contents are unchanged.
	const ids = JSON.stringify(photos?.map((p) => p.id) ?? []);
	const hasPhoto = useEffectEvent((id: string) => loaded?.id === meetingId && loaded?.blobs.has(id));
	useEffect(() => {
		if (!meetingId) return;
		const controller = new AbortController();
		const { signal } = controller;
		const running = new Set<string>();
		function loadPhotos() {
			if (!meetingId) return;
			for (const id of JSON.parse(ids) as string[]) {
				if (local?.has(id) || hasPhoto(id) || running.has(id)) continue;
				running.add(id);
				void retryMeetingMedia(
					() => api.meetingPhoto(meetingId, id, AbortSignal.any([signal, AbortSignal.timeout(30000)])),
					signal,
				)
					.then((blob) => {
						if (signal.aborted || !blob?.size) return;
						setLoaded((previous) => ({
							id: meetingId,
							blobs: new Map(previous?.id === meetingId ? previous.blobs : []).set(id, blob),
						}));
					})
					.catch(() => {})
					.finally(() => running.delete(id));
			}
		}
		loadPhotos();
		window.addEventListener("online", loadPhotos);
		return () => {
			window.removeEventListener("online", loadPhotos);
			controller.abort();
		};
	}, [api, meetingId, ids, local]);
	return useMemo(
		() => new Map([...(loaded?.id === meetingId && loaded ? loaded.blobs : []), ...(local ?? [])]),
		[loaded, meetingId, local],
	);
}

/**
 * The timeline items of a scene, in milliseconds from the recording's server start: every photo,
 * clip and in-recording chat line is placed on the same axis as the transcript (DESIGN 3.2). Photos
 * without bytes yet are skipped by `liveRecordingRows`, so a slow download never leaves a hole.
 */
export function sceneTimelineItems(
	scene: MeetingLiveCurrent,
	photos: ReadonlyMap<string, Blob>,
	messages: readonly Message[],
): LiveTimelineItem[] {
	const origin = scene.startedAtMs;
	const items: LiveTimelineItem[] = [];
	for (const photo of scene.photos ?? []) {
		const image = photos.get(photo.id);
		if (!image) continue;
		items.push({
			kind: "photo",
			id: photo.id,
			atMs: Math.max(0, photo.serverAtMs - origin),
			sourceId: photo.sourceId,
			photo: {
				id: photo.id,
				ownerId: "",
				recordingId: scene.meetingId,
				elapsedMs: Math.max(0, photo.serverAtMs - origin),
				image,
			},
		});
	}
	for (const clip of scene.clips ?? []) {
		items.push({
			kind: "clip",
			meetingId: scene.meetingId,
			id: clip.id,
			atMs: Math.max(0, clip.serverAtMs - origin),
			durationMs: clip.durationMs,
			sourceId: clip.sourceId,
		});
	}
	for (const note of scene.notes ?? []) {
		items.push({ kind: "note", id: note.id, atMs: Math.max(0, note.serverAtMs - origin), text: note.text });
	}
	for (const message of messages) {
		const ref = message.inRecording;
		if (!ref || ref.meetingId !== scene.meetingId || !message.body) continue;
		items.push({
			kind: "message",
			id: message.id,
			atMs: Math.max(0, ref.serverAtMs - origin),
			sender: message.senderKind === "bot" ? "bot" : "owner",
			text: message.body,
			messageId: message.id,
		});
	}
	return items;
}

/** The transcript of a scene, in the shared reading format. */
export function sceneTranscript(scene: MeetingLiveCurrent) {
	return liveTranscriptEntries(scene.transcript ?? "");
}

export type { MeetingLiveItem };
