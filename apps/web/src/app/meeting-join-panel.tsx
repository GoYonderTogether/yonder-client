import { recordingDuration } from "@yonder/feature-meetings";
import type { MeetingLiveCurrent } from "@yonder/protocol";
import { keys, useApi, useDataQueryClient, useMessages } from "@yonder/ui-data";
import { Mic } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { mergeMeetingPreview } from "../lib/meeting-preview.ts";
import { liveTranscriptEntries } from "./live-transcript.ts";
import {
	deviceIdentity,
	deviceShortName,
	saveLiveNote,
	sceneTimelineItems,
	uploadLiveClip,
	useLiveSource,
	useScenePhotos,
} from "./meeting-live-scene.ts";
import { MeetingRecordingPanel } from "./meeting-recording-panel.tsx";
import type { MeetingBackup } from "./use-meeting-backup.ts";

const NO_PHOTOS: never[] = [];

/**
 * The panel a joined device sees: the same body, with the recording's transcript, the photos and
 * clips other devices added, and the chat lines sent while it ran, all on the server clock. This
 * device's own role is viewer until the person taps to record or to take photos.
 */
export function MeetingJoinPanel({
	scene,
	ownerId,
	offline,
	onCollapse,
	onSendMessage,
	onEndRequest,
	backup,
	onLocalMediaFinish,
	showComposer,
}: {
	scene: MeetingLiveCurrent;
	ownerId?: string | undefined;
	offline: boolean;
	onCollapse: () => void;
	onEndRequest: () => void;
	backup?: MeetingBackup | undefined;
	onLocalMediaFinish?: ((finish: (() => Promise<void>) | null) => void) | undefined;
	onSendMessage?: ((text: string) => Promise<void>) | undefined;
	showComposer: boolean;
}) {
	const { t } = useTranslation();
	const api = useApi();
	const queryClient = useDataQueryClient();
	const photos = useScenePhotos(scene.meetingId, scene.photos);
	const messages = useMessages(scene.conversationId);
	const source = useLiveSource(scene.meetingId);
	const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
	const pendingNote = useRef<{ text: string; id: string } | undefined>(undefined);
	const activeBackup = backup?.active?.backup.meetingId === scene.meetingId ? backup.active : undefined;
	const knownLocalSource = scene.sources.find((entry) => entry.deviceId === deviceIdentity() && entry.leftAt === null);
	const currentSourceId = activeBackup?.backup.sourceId ?? source.sourceId ?? knownLocalSource?.id;
	const clockOffsetMs =
		activeBackup?.backup.clockOffsetMs ??
		(source.sourceId ? source.clockOffsetMs : (knownLocalSource?.clockOffsetMs ?? 0));
	async function recordHere() {
		await backup?.start(scene.meetingId, scene.conversationId, scene.title, async () => {
			const joined = await source.join("backup_audio");
			if (joined?.role !== "backup_audio") throw new Error("backup_source_unavailable");
			return joined;
		});
	}
	async function visualSource() {
		if (currentSourceId) return { sourceId: currentSourceId, clockOffsetMs };
		const joined = await source.join("camera");
		if (!joined) throw new Error("camera_source_unavailable");
		return joined;
	}
	// A photo taken on a joined device goes to the recording with this source and its server time, so
	// the next scene read places it on the shared axis.
	async function uploadPhoto(image: Promise<Blob>, elapsedMs: number) {
		const blob = await image;
		const local = await visualSource();
		const photoId = crypto.randomUUID();
		await api.uploadMeetingLivePhoto(
			scene.meetingId,
			photoId,
			elapsedMs,
			blob,
			AbortSignal.timeout(30_000),
			local.sourceId,
		);
		if (ownerId) void queryClient.invalidateQueries({ queryKey: keys.storageQuota(ownerId) });
	}
	async function takePhotos() {
		// An audio source can also contribute photos without changing its original recording role.
		await visualSource();
	}
	async function addNote(text: string) {
		const note = pendingNote.current?.text === text ? pendingNote.current : { text, id: crypto.randomUUID() };
		pendingNote.current = note;
		await saveLiveNote(api, queryClient, scene.meetingId, text, note.id);
		if (pendingNote.current === note) pendingNote.current = undefined;
	}
	// A video clip recorded on this device goes straight to object storage (DESIGN 4.3), placed on the
	// recording by server time: the camera reports a device-clock start, and the clock offset measured
	// on join turns it into the server's clock. It shows on the timeline when its commit returns.
	async function uploadClip(clip: Blob, info: { startedAtMs: number; durationMs: number; contentType: string }) {
		const local = await visualSource();
		await uploadLiveClip({
			api,
			meetingId: scene.meetingId,
			sourceId: local.sourceId,
			blob: clip,
			contentType: info.contentType,
			serverAtMs: info.startedAtMs - local.clockOffsetMs,
			durationMs: info.durationMs,
		});
		void queryClient.invalidateQueries({ queryKey: keys.meetings.liveScene() });
		if (ownerId) void queryClient.invalidateQueries({ queryKey: keys.storageQuota(ownerId) });
	}
	// A photo reaches the Bot only when the person sends it (DESIGN 3.5): it goes into the recording's
	// conversation as an attachment, so the Bot sees the same picture the timeline shows.
	async function sendPhotoToBot(photoId: string) {
		const image = photos.get(photoId);
		if (!image || sent.has(photoId)) return;
		const attachment = await api.uploadAttachment(
			new File([image], `${photoId}.jpg`, { type: "image/jpeg" }),
			crypto.randomUUID(),
		);
		await api.sendMessage(scene.conversationId, {
			type: "text",
			body: "",
			clientNonce: crypto.randomUUID(),
			attachmentIds: [attachment.id],
		});
		setSent((previous) => new Set(previous).add(photoId));
		void queryClient.invalidateQueries({ queryKey: keys.messages.latest(scene.conversationId) });
		if (ownerId) void queryClient.invalidateQueries({ queryKey: keys.storageQuota(ownerId) });
	}
	const items = useMemo(
		() => sceneTimelineItems(scene, photos, messages.data?.pages.flatMap((page) => page.items) ?? []),
		[scene, photos, messages.data],
	);
	const transcript = useMemo(
		() => liveTranscriptEntries(mergeMeetingPreview(scene.transcript ?? "", scene.captions ?? [])),
		[scene.captions, scene.transcript],
	);
	// The primary audio device left: the others keep the panel and say where the audio is (DESIGN 3.4).
	const primary = scene.sources.find((source) => source.role === "primary_audio");
	const deviceLeftName = primary?.leftAt ? primary.deviceName : undefined;
	return (
		<MeetingRecordingPanel
			title={scene.title?.trim() || t("meetingRecorder.liveTitle")}
			durationMs={Math.max(0, Date.now() - scene.startedAtMs)}
			paused={scene.captureState === "paused"}
			sources={
				currentSourceId && !scene.sources.some((entry) => entry.id === currentSourceId)
					? [
							...scene.sources,
							{
								id: currentSourceId,
								deviceId: "this-device",
								deviceName: deviceShortName(),
								role: activeBackup ? "backup_audio" : "viewer",
								joinedAt: scene.startedAtMs,
								leftAt: null,
								clockOffsetMs: 0,
							},
						]
					: scene.sources
			}
			currentSourceId={currentSourceId ?? null}
			transcript={transcript}
			photos={NO_PHOTOS}
			items={items.map((item) => (item.kind === "photo" ? { ...item, sentToBot: sent.has(item.id) } : item))}
			offline={offline || Boolean(source.error)}
			asrUnavailable={false}
			deviceLeftName={deviceLeftName}
			collapseLabel={t("meetingRecorder.collapse")}
			onCollapse={onCollapse}
			onEndRequest={onEndRequest}
			onPhoto={uploadPhoto}
			onClip={uploadClip}
			onLocalMediaFinish={onLocalMediaFinish}
			onRecordHere={backup && !activeBackup && scene.captureState === "recording" ? recordHere : undefined}
			onStopRecordHere={activeBackup ? () => backup?.stop(scene.meetingId) : undefined}
			backupRecording={Boolean(activeBackup)}
			backupPending={backup?.starting === scene.meetingId}
			cameraAvailable
			onCamera={takePhotos}
			onSendToBot={sendPhotoToBot}
			onSendMessage={onSendMessage}
			onAddRecordingNote={addNote}
			ticking
			showComposer={showComposer}
		/>
	);
}

/**
 * A device that is not recording joins the recording another device started (DESIGN 3.3): the
 * capsule sits where this device's own capsule would, names the recorder and its duration, and
 * opens the same panel with the default role of watching and chatting. Nothing here turns on this
 * device's microphone.
 */
export function MeetingJoinCapsule({
	scene,
	onOpen,
	hidden,
}: {
	scene: MeetingLiveCurrent;
	onOpen: () => void;
	hidden?: boolean;
}) {
	const { t } = useTranslation();
	const audio = scene.sources.find((source) => source.role === "primary_audio");
	const device = audio?.deviceName || t("meetingRecorder.name");
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	const duration = recordingDuration(Math.max(0, now - scene.startedAtMs));
	return (
		<section
			className="meeting-capsule meeting-capsule-join"
			aria-label={t("meetingRecorder.recording")}
			data-measure-only={hidden || undefined}
			aria-hidden={hidden || undefined}
			inert={hidden}
		>
			<button
				type="button"
				className="meeting-capsule-expand"
				onClick={onOpen}
				aria-label={t("meetingRecorder.expand")}
			>
				<Mic size={14} aria-hidden="true" />
				<span className="meeting-capsule-caption">{t("meetingRecorder.joinRecording", { device, duration })}</span>
			</button>
		</section>
	);
}
