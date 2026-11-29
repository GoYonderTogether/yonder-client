import { recordingDuration } from "@yonder/feature-meetings";
import type { MeetingLiveCurrent, MeetingSourceRole } from "@yonder/protocol";
import { keys, useApi, useDataQueryClient, useMessages } from "@yonder/ui-data";
import { Mic } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { mergeMeetingPreview } from "../lib/meeting-preview.ts";
import { liveTranscriptEntries } from "./live-transcript.ts";
import {
	deviceShortName,
	sceneTimelineItems,
	uploadLiveClip,
	useLiveSource,
	useScenePhotos,
} from "./meeting-live-scene.ts";
import { MeetingRecordingPanel } from "./meeting-recording-panel.tsx";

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
	showComposer,
}: {
	scene: MeetingLiveCurrent;
	ownerId?: string | undefined;
	offline: boolean;
	onCollapse: () => void;
	onEndRequest: () => void;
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
	// This device is viewer until the person taps: 「也用这台录音」 makes it a backup track (DESIGN 3.3),
	// the camera makes it a photo source. Neither opens anything on its own.
	const [role, setRole] = useState<MeetingSourceRole>("viewer");
	async function recordHere() {
		const joined = await source.join("backup_audio");
		if (joined) setRole("backup_audio");
	}
	// A photo taken on a joined device goes to the recording with this source and its server time, so
	// the next scene read places it on the shared axis.
	async function uploadPhoto(image: Promise<Blob>, elapsedMs: number) {
		if (!source.sourceId) return;
		const blob = await image;
		const photoId = crypto.randomUUID();
		const response = await fetch(
			`/v1/meetings/${encodeURIComponent(scene.meetingId)}/live/photos/${encodeURIComponent(photoId)}?elapsedMs=${elapsedMs}&source=${encodeURIComponent(source.sourceId)}`,
			{ method: "POST", credentials: "include", body: blob, headers: { "content-type": "image/jpeg" } },
		);
		if (!response.ok) throw new Error(await response.text());
		if (ownerId) void queryClient.invalidateQueries({ queryKey: keys.storageQuota(ownerId) });
	}
	async function takePhotos() {
		if (!source.sourceId) {
			const joined = await source.join("camera");
			if (!joined) return;
		} else await source.setRole("camera");
		setRole("camera");
	}
	// A video clip recorded on this device goes straight to object storage (DESIGN 4.3), placed on the
	// recording by server time: the camera reports a device-clock start, and the clock offset measured
	// on join turns it into the server's clock. It shows on the timeline when its commit returns.
	async function uploadClip(clip: Blob, info: { startedAtMs: number; durationMs: number; contentType: string }) {
		if (!source.sourceId) return;
		await uploadLiveClip({
			api,
			meetingId: scene.meetingId,
			sourceId: source.sourceId,
			blob: clip,
			contentType: info.contentType,
			serverAtMs: info.startedAtMs + source.clockOffsetMs,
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
				source.sourceId
					? [
							...scene.sources,
							{
								id: source.sourceId,
								deviceId: "this-device",
								deviceName: deviceShortName(),
								role,
								joinedAt: scene.startedAtMs,
								leftAt: null,
								clockOffsetMs: 0,
							},
						]
					: scene.sources
			}
			currentSourceId={source.sourceId ?? null}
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
			onClip={source.sourceId ? uploadClip : undefined}
			onRecordHere={role === "viewer" ? recordHere : undefined}
			cameraAvailable
			onCamera={() => void takePhotos()}
			onSendToBot={sendPhotoToBot}
			onSendMessage={onSendMessage}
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
