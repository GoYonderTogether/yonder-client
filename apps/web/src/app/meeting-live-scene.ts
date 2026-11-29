import type {
	MeetingLiveClip,
	MeetingLiveCurrent,
	MeetingLiveItem,
	MeetingLivePhotoItem,
	MeetingSourceRole,
	Message,
} from "@yonder/protocol";
import { type Endpoints, keys, useApi, useData, useDataQueryClient } from "@yonder/ui-data";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type LiveTimelineItem, liveTranscriptEntries } from "./live-transcript.ts";

const REFRESH_MS = 2000;
const SCENE_CHECK_MS = 60_000;

function refreshScene(previous: MeetingLiveCurrent | null | undefined, next: MeetingLiveCurrent | null) {
	return next && previous?.meetingId === next.meetingId && previous.captions && next.captureState === "recording"
		? { ...next, captions: previous.captions }
		: next;
}

/**
 * The account's recording in progress, wherever it started, read from
 * `GET /v1/meetings/live/current` (DESIGN 4.2). The cache is the source of truth: this hook reads it
 * once, and the realtime events (`meeting.live.state/source/item`) patch it in place, so a pause on
 * one device shows on another within a second. While the socket is down, a 2 s poll keeps the
 * reader current until it returns. An occasional read also expires abandoned scenes. A failed read stays silent: the capsule simply does not appear
 * (real failure text is Phase C's job).
 */
export function useMeetingLiveScene(accountId: string | undefined) {
	const api = useApi();
	const queryClient = useDataQueryClient();
	const { realtime } = useData();
	const socketStatus = useSyncExternalStore(
		realtime.subscribe,
		() => realtime.status,
		() => "idle",
	);
	const [scene, setScene] = useState<MeetingLiveCurrent | null>(null);
	const active = useRef(true);
	// One stable key for the account, which the realtime writers patch; memoized so the effects below
	// do not re-run on every render.
	const cacheKey = useMemo(() => keys.meetings.liveScene(), []);

	// One read when the account is known; the events carry the rest. The recording belongs to the
	// account, so every tab and every conversation shows it (FLOATING-LAYER 2.1).
	useEffect(() => {
		active.current = true;
		if (!accountId) {
			queryClient.setQueryData<MeetingLiveCurrent | null>(cacheKey, null);
			return;
		}
		const controller = new AbortController();
		void (async () => {
			try {
				const body = await api.currentLiveMeeting(controller.signal);
				if (!active.current || controller.signal.aborted) return;
				const next = body?.live ?? null;
				queryClient.setQueryData<MeetingLiveCurrent | null>(cacheKey, (previous) => refreshScene(previous, next));
			} catch {
				// Offline or the server has no live endpoint yet: no scene, and the local recorder's own
				// capsule keeps working.
			}
		})();
		return () => {
			active.current = false;
			controller.abort();
		};
	}, [accountId, api, queryClient, cacheKey]);

	// Abandoned scenes have no live source to send an end event.
	useEffect(() => {
		if (!accountId) return;
		if (socketStatus !== "open") {
			queryClient.setQueryData<MeetingLiveCurrent | null>(cacheKey, (previous) =>
				previous?.captions?.length ? { ...previous, captions: [] } : previous,
			);
		}
		const controller = new AbortController();
		const timer = setInterval(
			() => {
				void (async () => {
					try {
						const body = await api.currentLiveMeeting(controller.signal);
						if (!active.current || controller.signal.aborted) return;
						const next = body?.live ?? null;
						queryClient.setQueryData<MeetingLiveCurrent | null>(cacheKey, (previous) => refreshScene(previous, next));
					} catch {
						// Keep the last scene; the next tick tries again.
					}
				})();
			},
			socketStatus === "open" ? SCENE_CHECK_MS : REFRESH_MS,
		);
		return () => {
			controller.abort();
			clearInterval(timer);
		};
	}, [accountId, socketStatus, api, queryClient, cacheKey]);

	// Mirror the cache into render state; the realtime writers update this key directly.
	useEffect(() => {
		const read = () => {
			if (!active.current) return;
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

	return scene;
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
	const joined = useRef<string | undefined>(undefined);

	async function join(role: MeetingSourceRole) {
		if (!meetingId || busy) return undefined;
		setBusy(true);
		setError(undefined);
		try {
			const deviceId = deviceIdentity();
			// Three round trips; the fastest one is least skewed by network delay, so its offset is the
			// one the recording is placed by (DESIGN 4.1). Each reply's server time is taken halfway
			// through its round trip.
			let best = { sourceId: "", serverAtMs: 0, clientMid: 0, roundTrip: Number.POSITIVE_INFINITY };
			for (let attempt = 0; attempt < 3; attempt++) {
				const clientAtMs = Date.now();
				const body = await api.joinLiveMeetingSource(meetingId, {
					deviceId,
					deviceName: deviceShortName(),
					role,
					clientAtMs,
				});
				const roundTrip = Date.now() - clientAtMs;
				joined.current = body.sourceId;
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
			if (joined.current) await api.updateLiveMeetingSource(meetingId, joined.current, { clockOffsetMs: offset });
			return { ...best, clockOffsetMs: offset };
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
			return undefined;
		} finally {
			setBusy(false);
		}
	}

	async function setRole(role: MeetingSourceRole) {
		if (!meetingId || !joined.current || busy) return;
		setBusy(true);
		setError(undefined);
		try {
			await api.updateLiveMeetingSource(meetingId, joined.current, { role });
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	}

	return { join, setRole, busy, error, sourceId, clockOffsetMs };
}

/**
 * Upload one camera clip to a running recording (DESIGN 4.3): sign a direct object-storage upload,
 * PUT the bytes straight to it with the signed headers, then commit so it lands on the timeline by
 * server time. The bytes go to the storage host, never the server's own uplink. `serverAtMs` is the
 * clip's start on the recording's server clock (the device clock plus the offset measured on join);
 * no application-level duration cap — the size is bounded only by the single PUT the storage accepts.
 */
export async function uploadLiveClip({
	api,
	meetingId,
	sourceId,
	blob,
	contentType,
	serverAtMs,
	durationMs,
}: {
	api: Endpoints;
	meetingId: string;
	sourceId: string;
	blob: Blob;
	contentType: string;
	/** The clip's start on the recording's server clock, epoch ms. */
	serverAtMs: number;
	durationMs: number;
}): Promise<MeetingLiveClip> {
	const sign = await api.signLiveMeetingClip(meetingId, { sourceId, contentType });
	const upload = await fetch(sign.uploadUrl, {
		method: "PUT",
		headers: sign.headers,
		body: blob,
	});
	if (!upload.ok) throw new Error(`clip upload failed: ${upload.status} ${upload.statusText}`);
	return api.commitLiveMeetingClip(meetingId, sign.clipId, {
		serverAtMs: Math.round(serverAtMs),
		durationMs,
		byteLength: blob.size,
	});
}

/** The same installation id the account already binds this device to, an honest "device identity". */
function deviceIdentity() {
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
export function useScenePhotos(meetingId: string | undefined, photos: readonly MeetingLivePhotoItem[] | undefined) {
	const [blobs, setBlobs] = useState<Map<string, Blob>>(new Map());
	const requested = useRef(new Set<string>());
	useEffect(() => {
		if (!meetingId) return;
		let disposed = false;
		for (const photo of photos ?? []) {
			if (requested.current.has(photo.id)) continue;
			requested.current.add(photo.id);
			void fetch(`/v1/meetings/${encodeURIComponent(meetingId)}/live/photos/${encodeURIComponent(photo.id)}/content`, {
				credentials: "include",
			})
				.then((response) => (response.ok ? response.blob() : undefined))
				.then((blob) => {
					if (disposed || !blob) return;
					setBlobs((previous) => new Map(previous).set(photo.id, blob));
				})
				.catch(() => undefined);
		}
		return () => {
			disposed = true;
		};
	}, [meetingId, photos]);
	return blobs;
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
			id: clip.id,
			atMs: Math.max(0, clip.serverAtMs - origin),
			durationMs: clip.durationMs,
			sourceId: clip.sourceId,
		});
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
