import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@yonder/api-client";
import type { MeetingRecord, MeResponse } from "@yonder/protocol";
import { useState } from "react";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";
import { chatCacheGeneration } from "../storage/chat-cache.ts";
import { discardMedia } from "../storage/media-cache.ts";

export function useMeetings(conversationId: string | null, options: { enabled: boolean; uploading: boolean }) {
	const api = useApi();
	return useQuery({
		queryKey: keys.meetings.list(conversationId ?? ""),
		queryFn: () => api.meetings(conversationId ?? ""),
		enabled: Boolean(conversationId) && options.enabled,
		refetchOnWindowFocus: true,
		refetchInterval: (query) =>
			query.state.status !== "error" &&
			(options.uploading ||
				query.state.data?.items.some((item) => !["completed", "failed", "unknown"].includes(item.status)))
				? 2000
				: false,
	});
}

export function useMeeting(id: string | null, readerOpen = false) {
	const api = useApi();
	const client = useQueryClient();
	const queryKey = keys.meetings.detail(id ?? "");
	return useQuery({
		queryKey,
		queryFn: async () => {
			const owner = client.getQueryData<MeResponse>(keys.me())?.member.id;
			const previous = client.getQueryData<MeetingRecord>(queryKey);
			const generation = chatCacheGeneration();
			try {
				const meeting = await api.meeting(id ?? "");
				if (
					owner &&
					generation === chatCacheGeneration() &&
					meeting.audioRetained === false &&
					previous?.audioRetained !== false
				)
					discardMedia(
						owner,
						meeting.segments.map(({ index }) => ({ meetingId: meeting.id, segmentIndex: index })),
					);
				return meeting;
			} catch (error) {
				if (owner && previous && generation === chatCacheGeneration() && meetingAccessLost(error)) {
					discardMedia(owner, [
						...previous.segments.map(({ index }) => ({ meetingId: previous.id, segmentIndex: index })),
						...(previous.photos ?? []).map(({ clientPhotoId }) => ({ meetingId: previous.id, photoId: clientPhotoId })),
					]);
				}
				throw error;
			}
		},
		enabled: Boolean(id),
		// Cached raw evidence may get backfilled after a link to a later batch was shared.
		staleTime: 0,
		refetchOnWindowFocus: true,
		refetchInterval: (query) => {
			const meeting = query.state.data;
			if (!meeting || meetingAccessLost(query.state.error)) return false;
			if (!["completed", "failed", "unknown"].includes(meeting.status)) return 2000;
			// The second device may come back online after the first recording has finished.
			return readerOpen ? 30_000 : false;
		},
	});
}

export function meetingAccessLost(error: unknown): boolean {
	return error instanceof ApiError && (error.status === 403 || error.status === 404);
}

export function useMeetingActions() {
	const api = useApi();
	const client = useQueryClient();
	return {
		retry: useMutation({
			mutationFn: ({ id, confirmUnknown }: { id: string; confirmUnknown: boolean }) =>
				api.retryMeeting(id, { confirmUnknown }),
			onSuccess: async (record) => {
				client.setQueryData(keys.meetings.detail(record.id), record);
				await client.invalidateQueries({ queryKey: keys.meetings.all() });
			},
		}),
	};
}

function useRecordingSession() {
	const api = useApi();
	const client = useQueryClient();
	const account = () => client.getQueryData<MeResponse>(keys.me())?.member.id;
	const [session] = useState(() => ({ owner: account(), generation: chatCacheGeneration() }));
	const current = () => session.owner && session.owner === account() && session.generation === chatCacheGeneration();
	return { api, client, session, current };
}

export function useMeetingSpeaker(id: string) {
	const { api, client, current } = useRecordingSession();
	const queryKey = keys.meetings.detail(id);
	return useMutation({
		networkMode: "always",
		scope: { id: `meeting-speakers:${id}` },
		mutationFn: (label: NonNullable<MeetingRecord["speakerLabels"]>[number]) => {
			if (!current()) throw new Error("Recording session changed");
			return api.setMeetingSpeaker(id, label);
		},
		onSuccess: async ({ speakerLabels }) => {
			if (!current()) return;
			await client.cancelQueries({ queryKey });
			if (current()) {
				client.setQueryData<MeetingRecord>(queryKey, (meeting) =>
					meeting?.id === id ? { ...meeting, speakerLabels } : meeting,
				);
				void client.invalidateQueries({ queryKey: keys.meetings.audience(id) });
			}
		},
	});
}

export function useMeetingAudience(id?: string | null) {
	const api = useApi();
	return useQuery({
		queryKey: keys.meetings.audience(id ?? ""),
		queryFn: () => api.meetingAudience(id ?? ""),
		enabled: Boolean(id),
		staleTime: 30_000,
	});
}

export function useMeetingOfflineMerge(id: string, pair: NonNullable<MeetingRecord["offlineMerge"]>) {
	const { api, client, session, current } = useRecordingSession();
	return useMutation({
		// A decision made offline must not replay later under a different account or pair.
		networkMode: "always",
		mutationFn: async (action: "merge" | "dismiss" | "undo" | "transcribe") => {
			if (!current()) throw new Error("Recording session changed");
			if (action === "transcribe") {
				await api.processMeeting(id);
				return;
			}
			const result = await api.resolveOfflineMerge(id, { action, pairId: pair.pairId });
			if (current()) return result;
		},
		onSettled: (result, error, action) => {
			if (!current()) return;
			const ids = new Set(pair.originals.map((source) => source.id));
			if (result?.mergedId) ids.add(result.mergedId);
			if (pair.mergedId) ids.add(pair.mergedId);
			if (!error && action === "undo" && pair.mergedId) {
				const key = keys.meetings.detail(pair.mergedId);
				const derived = client.getQueryData<MeetingRecord>(key);
				if (derived && session.owner) {
					discardMedia(
						session.owner,
						derived.segments.map(({ index }) => ({ meetingId: derived.id, segmentIndex: index })),
					);
				}
				client.removeQueries({ queryKey: key });
				client.removeQueries({ queryKey: keys.items.detail(pair.mergedId) });
				ids.delete(pair.mergedId);
			}
			let refreshed: Promise<void> | undefined;
			for (const recording of ids) {
				const refresh = client.invalidateQueries({ queryKey: keys.meetings.detail(recording) });
				if (recording === id && action !== "undo") refreshed = refresh;
				void client.invalidateQueries({ queryKey: keys.items.detail(recording) });
			}
			void client.invalidateQueries({ queryKey: keys.items.lists() });
			void client.invalidateQueries({ queryKey: keys.meetings.lists() });
			// Keep the decision disabled until the reader reflects it, particularly a paid transcription.
			return refreshed;
		},
	});
}
