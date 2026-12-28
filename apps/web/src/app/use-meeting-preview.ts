import { useData, useSessionStore } from "@yonder/ui-data";
import { useLayoutEffect, useRef, useState } from "react";
import { isTauri } from "../lib/keychain.ts";
import { captionSaver, nativeRecognizer } from "../lib/meeting-device-preview.ts";
import { readMeetingPreview, STOP_DRAIN_MS } from "../lib/meeting-preview.ts";
import { readMeetingPreviewAudio } from "../lib/meeting-recorder.ts";
import { MEETING_FINISH_MS, type VoiceSentence } from "../lib/voice-transcript.ts";

const EMPTY: { sentences: VoiceSentence[]; error: string | null } = { sentences: [], error: null };
type Observation = { scope: string; error: string | null; sentences: { key: string; value: VoiceSentence }[] };

export function useMeetingPreview(
	ownerId: string | null,
	recordingId: string | undefined,
	enabled: boolean,
	meetingId: string | undefined,
	paused: boolean,
	closing: Map<string, Promise<unknown>>,
	cloudAvailable = true,
	preferCloud = false,
) {
	const { api, client } = useData();
	const latest = useRef({ ownerId, recordingId, meetingId, paused, cloudAvailable });
	latest.current = { ownerId, recordingId, meetingId, paused, cloudAvailable };
	const [observation, setObservation] = useState<Observation>();
	const scope = ownerId && recordingId ? JSON.stringify([ownerId, recordingId]) : undefined;

	useLayoutEffect(() => {
		if (!ownerId || !recordingId || !scope || !enabled) return;
		const readerId = crypto.randomUUID();
		const sameOwner = () => latest.current.ownerId === ownerId && useSessionStore.getState().status === "signed-in";
		const current = () => sameOwner() && latest.current.recordingId === recordingId;
		function update(change: (state: Observation) => Observation) {
			if (!current()) return;
			setObservation((previous) =>
				previous && previous.scope === scope
					? change(previous)
					: change({ scope: scope as string, error: null, sentences: [] }),
			);
		}
		const close = readMeetingPreview({
			preferCloud,
			device: isTauri()
				? nativeRecognizer(ownerId, readerId, captionSaver(client, api, recordingId, sameOwner))
				: undefined,
			cloudAvailable: () => latest.current.cloudAvailable,
			discardDevice: () =>
				update((previous) => ({
					...previous,
					sentences: previous.sentences.filter(({ key, value }) => value.final || !key.startsWith(`${readerId}:0:`)),
				})),
			read: () => readMeetingPreviewAudio(ownerId, recordingId, readerId),
			release: () => readMeetingPreviewAudio(ownerId, recordingId, readerId, true),
			meetingId: () => (current() ? latest.current.meetingId : undefined),
			open: (id) => api.openVoiceSocket({ meetingId: id }),
			onSentence(session, sentence) {
				const prefix = `${readerId}:${session}:`;
				const key = `${prefix}${sentence.sentenceId}`;
				update((previous) => ({
					...previous,
					sentences: [
						...previous.sentences.filter(
							(item) => item.key !== key && (item.value.final || item.key.startsWith(prefix)),
						),
						{ key, value: sentence },
					].slice(-32),
				}));
			},
			onError(error) {
				update((previous) =>
					previous.error === error
						? previous
						: {
								...previous,
								error,
								sentences: error ? previous.sentences.filter(({ value }) => value.final) : previous.sentences,
							},
				);
			},
		});
		return () => {
			const graceful = sameOwner() && (!latest.current.recordingId || current());
			const drain = graceful && (!latest.current.recordingId || latest.current.paused);
			const pending = close(graceful, drain).then(() => {
				update((previous) => ({
					...previous,
					sentences: previous.sentences.filter(({ key, value }) => value.final || !key.startsWith(`${readerId}:`)),
				}));
			});
			if (!graceful) return;
			let timeout: ReturnType<typeof setTimeout>;
			const end = Promise.race([
				Promise.all([closing.get(scope), pending]),
				new Promise<void>((resolve) => {
					timeout = setTimeout(resolve, MEETING_FINISH_MS + STOP_DRAIN_MS + 3_000);
				}),
			]).finally(() => {
				clearTimeout(timeout);
				if (closing.get(scope) === end) closing.delete(scope);
			});
			closing.set(scope, end);
		};
	}, [api, client, closing, enabled, ownerId, recordingId, scope, preferCloud]);

	return observation?.scope === scope && observation
		? { sentences: observation.sentences.map((sentence) => sentence.value), error: enabled ? observation.error : null }
		: EMPTY;
}
