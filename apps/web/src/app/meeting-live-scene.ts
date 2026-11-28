import type { MeetingLiveCurrent, MeetingLiveItem, MeetingLivePhotoItem, Message } from "@yonder/protocol";
import { useEffect, useRef, useState } from "react";
import { type LiveTimelineItem, liveTranscriptEntries } from "./live-transcript.ts";

/** Polling cadence while a recording runs; the realtime events of Phase B will replace it. */
const REFRESH_MS = 2000;

/**
 * The account's recording in progress for one conversation, read from
 * `GET /v1/meetings/live/current` (DESIGN 4.2). Phase A renders components against this shape with
 * fixture responses; Phase B swaps the transport, not the components. A failed read stays silent:
 * the capsule simply does not appear (real failure text is Phase C's job).
 */
export function useMeetingLiveScene(conversationId: string | undefined) {
	const [scene, setScene] = useState<MeetingLiveCurrent | null>(null);
	const active = useRef(true);
	useEffect(() => {
		active.current = true;
		if (!conversationId) {
			setScene(null);
			return;
		}
		const controller = new AbortController();
		const read = async () => {
			try {
				const response = await fetch("/v1/meetings/live/current", {
					credentials: "include",
					signal: controller.signal,
					headers: { accept: "application/json" },
				});
				if (!response.ok) return;
				const body = (await response.json()) as { live?: MeetingLiveCurrent | null };
				if (!active.current || controller.signal.aborted) return;
				const next = body?.live && body.live.conversationId === conversationId ? body.live : null;
				setScene((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
			} catch {
				// Offline or the server has no live endpoint yet: no scene, and the local recorder's own
				// capsule keeps working.
			}
		};
		void read();
		const timer = setInterval(() => void read(), REFRESH_MS);
		return () => {
			active.current = false;
			controller.abort();
			clearInterval(timer);
		};
	}, [conversationId]);
	return scene;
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
