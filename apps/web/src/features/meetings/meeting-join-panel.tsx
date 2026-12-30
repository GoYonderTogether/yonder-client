import { formatMeetingTime, type MeetingLiveCurrent } from "@yonder/protocol";
import { RecordingGlyph } from "@yonder/ui-components";
import { applyLiveItemAdded, keys, useApi, useDataQueryClient, useMessages } from "@yonder/ui-data";
import { type Ref, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MeetingBackup } from "../../app/use-meeting-backup.ts";
import type { ClipInfo } from "../../app/use-meeting-screen-capture.ts";
import { mergeMeetingPreview } from "../../lib/meeting-preview.ts";
import { DeviceText } from "../shared/device-reference.tsx";
import { liveTranscriptEntries } from "./live-transcript.ts";
import {
	deviceIdentity,
	deviceShortName,
	removeRecordingMedia,
	retryMeetingMedia,
	sceneTimelineItems,
	uploadLiveClip,
	useLiveSource,
	useScenePhotos,
} from "./meeting-live-scene.ts";
import { RecordingIndicator, recordingDuration } from "./meeting-recorder-capsule.tsx";
import { MeetingRecordingPanel } from "./meeting-recording-panel.tsx";

function observerStatus(scene: MeetingLiveCurrent, offline: boolean, disconnected: boolean, unconfirmed: boolean) {
	if (offline) return "meetingRecorder.observerOffline";
	if (disconnected) return "meetingRecorder.deviceRole.left";
	if (scene.captureInterrupted) return "meetingRecorder.interruptedCapsule";
	if (unconfirmed) return "meetingRecorder.captureUnconfirmed";
	if (scene.captureState === "paused") return "meetingRecorder.timerPaused";
	return undefined;
}

/**
 * The panel a joined device sees: the same body, with the recording's transcript, the photos and
 * clips other devices added, and the chat lines sent while it ran, all on the server clock. This
 * device's own role is viewer until the person taps to record or to take photos.
 */
export function MeetingJoinPanel({
	scene,
	unconfirmed = false,
	offline,
	onEndRequest,
	backup,
	foregroundOnly,
	onLocalMediaFinish,
}: {
	scene: MeetingLiveCurrent;
	unconfirmed?: boolean;
	offline: boolean;
	onEndRequest: () => void;
	backup?: MeetingBackup | undefined;
	foregroundOnly?: boolean | undefined;
	onLocalMediaFinish?: ((finish: (() => Promise<void>) | null) => void) | undefined;
}) {
	const { t } = useTranslation();
	const api = useApi();
	const queryClient = useDataQueryClient();
	const [localPhotos, setLocalPhotos] = useState(() => new Map<string, Blob>());
	const photos = useScenePhotos(scene.meetingId, scene.photos, localPhotos);
	const messages = useMessages(scene.conversationId);
	const source = useLiveSource(scene.meetingId);
	const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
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
		if (currentSourceId && !scene.sources.some((row) => row.id === currentSourceId && row.leftAt != null))
			return { sourceId: currentSourceId, clockOffsetMs };
		const joined = await source.join("camera");
		if (!joined) throw new Error("camera_source_unavailable");
		return joined;
	}
	// A photo taken on a joined device goes to the recording with this source and its server time, so
	// the next scene read places it on the shared axis.
	async function uploadPhoto(image: Promise<Blob>) {
		// The backup can start much later than the meeting. Date the photo at the shutter, before upload.
		const capturedAt = Date.now();
		const blob = await image;
		const local = await visualSource();
		const photoId = crypto.randomUUID();
		const elapsed = Math.max(0, capturedAt - local.clockOffsetMs - scene.startedAtMs);
		await retryMeetingMedia(() =>
			api.uploadMeetingLivePhoto(scene.meetingId, photoId, elapsed, blob, AbortSignal.timeout(30000), local.sourceId),
		);
		setLocalPhotos((previous) => new Map(previous).set(photoId, blob));
		applyLiveItemAdded(queryClient, {
			meetingId: scene.meetingId,
			item: {
				kind: "photo",
				id: photoId,
				sourceId: local.sourceId,
				serverAtMs: scene.startedAtMs + elapsed,
				byteLength: blob.size,
			},
		});
	}
	async function takePhotos() {
		// An audio source can also contribute photos without changing its original recording role.
		await visualSource();
	}
	// A video clip recorded on this device goes straight to object storage (DESIGN 4.3), placed on the
	// recording by server time: the camera reports a device-clock start, and the clock offset measured
	// on join turns it into the server's clock. It shows on the timeline when its commit returns.
	async function uploadClip(clip: Blob, info: ClipInfo) {
		const local = await visualSource();
		const saved = await uploadLiveClip({
			progress: info,
			api,
			meetingId: scene.meetingId,
			sourceId: local.sourceId,
			blob: clip,
			contentType: info.contentType,
			serverAtMs: info.startedAtMs - local.clockOffsetMs,
			durationMs: info.durationMs,
		});
		applyLiveItemAdded(queryClient, { meetingId: scene.meetingId, item: { kind: "clip", clip: saved } });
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
	}
	const items = useMemo(
		() => sceneTimelineItems(scene, photos, messages.data?.pages.flatMap((page) => page.items) ?? []),
		[scene, photos, messages.data],
	);
	const transcript = useMemo(
		() =>
			liveTranscriptEntries(mergeMeetingPreview(scene.transcript ?? "", scene.captions ?? [], scene.recentCaptionIds)),
		[scene.captions, scene.transcript, scene.recentCaptionIds],
	);
	// The primary audio device left: the others keep the panel and say where the audio is (DESIGN 3.4).
	const primary = scene.sources.find((source) => source.role === "primary_audio");
	const deviceLeftName = primary?.leftAt != null ? primary.deviceName : undefined;
	const status = observerStatus(scene, offline, primary?.leftAt != null, unconfirmed);
	const through = transcript.findLast((entry) => entry.timing)?.timing?.endMs;
	const detail = status
		? t(status)
		: through !== undefined
			? t("meetingRecorder.transcriptThrough", { time: formatMeetingTime(through) })
			: undefined;
	const device = primary?.deviceName;
	const observerLabel =
		device && !status ? t("meetingRecorder.remoteRecording", { device }) : device || t("meetingRecorder.name");
	const recording = activeBackup?.state === "recording";
	return (
		<MeetingRecordingPanel
			contextId={scene.meetingId}
			foregroundOnly={foregroundOnly}
			onJoinViewer={currentSourceId ? undefined : () => source.join("viewer")}
			observer={
				recording ? undefined : (
					<span className="meeting-observer">
						<span className="meeting-capsule-caption" title={observerLabel}>
							<DeviceText name={device} text={observerLabel} />
						</span>
						{detail ? <span className={status ? undefined : "meeting-transcript-through"}> · {detail}</span> : null}
					</span>
				)
			}
			title={scene.title?.trim() || t("meetingRecorder.panelTitle")}
			durationMs={recording ? activeBackup.durationMs : (through ?? 0)}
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
			photos={items.flatMap((item) => (item.kind === "photo" && item.photo ? [item.photo] : []))}
			items={items.map((item) => (item.kind === "photo" ? { ...item, sentToBot: sent.has(item.id) } : item))}
			offline={offline}
			liveSummary={scene.liveSummary}
			liveSummaryState={scene.liveSummaryState}
			onRemoveMedia={(kind, id) => removeRecordingMedia(api, queryClient, scene.meetingId, kind, id)}
			deviceLeftName={deviceLeftName}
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
		/>
	);
}

// A remote live scene may outlast the microphone while its final segment uploads.
export function MeetingJoinCapsule({
	scene,
	unconfirmed = false,
	offline,
	onOpen,
	capsuleRef,
	backupDurationMs,
}: {
	scene: MeetingLiveCurrent;
	unconfirmed?: boolean;
	offline?: boolean;
	onOpen: () => void;
	capsuleRef: Ref<HTMLElement>;
	backupDurationMs?: number | undefined;
}) {
	const { t } = useTranslation();
	const audio = scene.sources.find((source) => source.role === "primary_audio");
	const device = audio?.deviceName || t("meetingRecorder.name");
	const paused = scene.captureState === "paused";
	if (backupDurationMs === undefined) {
		const status = observerStatus(scene, Boolean(offline), audio?.leftAt != null, unconfirmed);
		const label = status
			? `${t(status)} · ${device}`
			: audio?.deviceName
				? t("meetingRecorder.observer", { device })
				: t("meetingRecorder.name");
		return (
			<section
				ref={capsuleRef}
				className="meeting-capsule meeting-observer-capsule"
				data-inactive={Boolean(status) || undefined}
				aria-label={label}
			>
				<button
					type="button"
					className="meeting-capsule-expand"
					aria-label={t("meetingRecorder.expand")}
					aria-description={label}
					aria-haspopup="dialog"
					title={label}
					onClick={onOpen}
				>
					<RecordingGlyph className="meeting-observer-glyph" aria-hidden="true" size={18} />
					<span className="meeting-capsule-caption">
						<DeviceText embedded name={audio?.deviceName} text={label} />
					</span>
				</button>
			</section>
		);
	}
	return (
		<RecordingIndicator
			durationMs={backupDurationMs}
			paused={paused}
			offline={Boolean(offline || audio?.leftAt)}
			label={
				paused
					? t("meetingRecorder.paused")
					: audio?.leftAt
						? t("meetingRecorder.otherDeviceLeft", { device })
						: offline
							? t("meetingRecorder.offlineLive")
							: t("meetingRecorder.localBackup", { duration: recordingDuration(backupDurationMs) })
			}
			onOpen={onOpen}
			capsuleRef={capsuleRef}
		/>
	);
}
