import type { Conversation, MeetingLiveCurrent } from "@yonder/protocol";
import { keys, useApi, useDataQueryClient, useMessages } from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MeetingBackup } from "../../app/use-meeting-backup.ts";
import type { ClipInfo } from "../../app/use-meeting-screen-capture.ts";
import { useMeetingSystemAudio } from "../../app/use-meeting-system-audio.ts";
import { MAIN_BOT_PATH } from "../../app/use-phone-tabs.ts";
import { archiveMeetingPhoto, listMeetingPhotos, type MeetingPhoto } from "../../lib/meeting-photos.ts";
import { useScopedNotice } from "../shared/notice.tsx";
import { CameraDraftError } from "./camera-draft.tsx";
import {
	MeetingRecorderCapsule,
	type MeetingRecorderController,
	type MeetingRecording,
	recordingDuration,
} from "./index.ts";
import { liveTranscriptEntries } from "./live-transcript.ts";
import { MeetingJoinCapsule, MeetingJoinPanel } from "./meeting-join-panel.tsx";
import {
	removeRecordingMedia,
	sceneTimelineItems,
	uploadLiveClip,
	useMeetingLiveScene,
	useScenePhotos,
} from "./meeting-live-scene.ts";
import { MeetingMicrophonePicker } from "./meeting-microphone-picker.tsx";
import { inputStatus } from "./meeting-recorder-capsule.tsx";
import { MeetingRecordingPanel } from "./meeting-recording-panel.tsx";
import type { RecordingBot } from "./recording-bot.ts";
import "./meeting-recording-surface.css";
import "./meeting-recording-rows.css";

export interface LiveMeetingCaption {
	recordingId: string;
	conversationId: string;
	segmentIndex: number;
	startMs?: number;
	text: string;
	isFinal: boolean;
}
interface LiveMeetingView {
	liveSummary?: MeetingLiveCurrent["liveSummary"];
	liveSummaryState?: MeetingLiveCurrent["liveSummaryState"];
	meetingId?: string | null | undefined;
	caption: LiveMeetingCaption | null;
	transcript: string;
	offline: boolean;
	asrErrorCode?: string | null;
	syncFailed?: boolean;
	storageFull?: boolean;
	previewEnabled?: boolean | undefined;
	cloudSpeakersAvailable?: boolean | undefined;
}
const NO_PHOTOS: MeetingPhoto[] = [];
const START_CHECK_MS = 2000;

// Two missed one-minute recorder heartbeats. Uploads and observer activity are not heartbeats.
// Both timestamps come from the server, so local clock skew cannot mark a healthy phone stale.
function useUnconfirmedCapture(scene: MeetingLiveCurrent | null) {
	const confirmed = scene?.captureState === "recording" ? scene.captureConfirmedAt : undefined;
	const serverTime = scene?.serverAtMs;
	const [expired, setExpired] = useState<number>();
	const remaining =
		confirmed !== undefined && serverTime !== undefined ? 120_000 - Math.max(0, serverTime - confirmed) : undefined;
	useEffect(() => {
		if (remaining === undefined || remaining <= 0) return;
		const timer = window.setTimeout(() => setExpired(confirmed), remaining);
		return () => window.clearTimeout(timer);
	}, [confirmed, remaining]);
	return remaining !== undefined && (remaining <= 0 || expired === confirmed);
}

type Session = {
	recordingBot?: RecordingBot | undefined;
	recorder: MeetingRecorderController;
	backup?: MeetingBackup | undefined;
	active?: MeetingRecording | undefined;
	interrupted?: MeetingRecording | undefined;
	live?: LiveMeetingView | undefined;
	start(target: Conversation): void;
};

function useOffline() {
	const [offline, setOffline] = useState(() => !navigator.onLine);
	useEffect(() => {
		const update = () => setOffline(!navigator.onLine);
		window.addEventListener("online", update);
		window.addEventListener("offline", update);
		return () => {
			window.removeEventListener("online", update);
			window.removeEventListener("offline", update);
		};
	}, []);
	return offline;
}

export function eligibleMeetingTarget(conversation: Conversation | undefined, owns: (id: string) => boolean) {
	return conversation?.kind === "direct" &&
		!conversation.visit &&
		conversation.members.some(({ memberId, kind }) => kind === "bot" && owns(memberId))
		? conversation
		: undefined;
}

export function openMeetingSource(
	current: string | undefined,
	target: string,
	primary: string | undefined,
	go: (path: string) => void,
) {
	if (current !== target) go(target === primary ? MAIN_BOT_PATH : `/messages/${encodeURIComponent(target)}`);
}

import type { ReactNode } from "react";

export interface RecordingSurface {
	status: ReactNode;
	/** The panel's body when it is open; the host places it in a side page or a full-screen dialog. */
	panel: ReactNode;
	/** The host places the confirmation above the current recording. */
	endConfirm: ReactNode;
	recordingPresent: boolean;
	/** The capsule follows the user across tabs. The listening pose belongs only to its source chat. */
	listeningConversationId: string | undefined;
	/** Below 960 the panel covers the chat as another side page does; at ≥960 it shares the window. */
	cover: boolean;
	/** The key the panel is open under — the recording scope, or the join scope. */
	openKey: string | undefined;
	collapse: () => Promise<boolean>;
	start: (target: Conversation | undefined) => void;
}

/**
 * The recording surface has three homes (DESIGN 3.1): a right side page at ≥ 960 px with the chat
 * still usable on the left, a covering side page between 640 and 960, and a full-screen page on a
 * phone under 640. The panel is one component; this hook owns its data and decides when it is
 * open, and the host puts `panel` into whichever frame the stylesheet chooses.
 */
export function useMeetingRecordingSurface(
	ownerId: string | null,
	foregroundConversationId: string | undefined,
	{ active, interrupted, recorder, backup, live, start }: Session,
	showSource: (target: Pick<Conversation, "id">) => void,
	options: { fullScreen: boolean },
): RecordingSurface {
	const { t } = useTranslation();
	const api = useApi();
	const queryClient = useDataQueryClient();
	const { fullScreen } = options;
	const id = active?.ownerId === ownerId ? active?.id : undefined;
	const source = active?.conversationId;
	const scope = id ? JSON.stringify([ownerId, id]) : undefined;
	const foreground = Boolean(id && source && source === foregroundConversationId);
	const isLive = Boolean(active && "transportMode" in active && active.transportMode === "live");
	const networkOffline = useOffline();
	const offline = isLive && (networkOffline || Boolean(live?.offline));
	const capsule = useRef<HTMLElement>(null);
	const seen = useRef<string | undefined>(undefined);
	const [expanded, setExpanded] = useState<string>();
	const [confirmingEnd, setConfirmingEnd] = useState(false);
	const [ending, setEnding] = useState(false);
	const [confirmingJoinEnd, setConfirmingJoinEnd] = useState(false);
	const joinMediaFinish = useRef<(() => Promise<void>) | null>(null);
	const registerJoinMediaFinish = useCallback((finish: (() => Promise<void>) | null) => {
		joinMediaFinish.current = finish;
	}, []);
	const [endError, setEndError] = useState<string>();
	const [photoArchive, setPhotoArchive] = useState<{ id: string; photos: MeetingPhoto[]; error?: boolean }>();
	const ownerMediaFinish = useRef<(() => Promise<void>) | null>(null);
	const registerOwnerMediaFinish = useCallback((finish: (() => Promise<void>) | null) => {
		ownerMediaFinish.current = finish;
	}, []);
	const caption = live?.caption;
	const latest = isLive && caption && caption.recordingId === id && caption.conversationId === source ? caption : null;
	const original = latest ? (live?.transcript ?? "") : "";
	const transcript = useMemo(() => liveTranscriptEntries(original), [original]);
	const previewError = !isLive
		? undefined
		: live?.storageFull
			? "storage_limit"
			: live?.syncFailed
				? "sync"
				: live?.previewEnabled !== false
					? (live?.asrErrorCode ?? undefined)
					: undefined;

	// The account's recording in progress, so a device that did not start it can join (DESIGN 3.3). It
	// belongs to the account, not to the open chat, so it shows on every tab (FLOATING-LAYER 2.1).
	const beforeStart = useRef<(() => Promise<void>) | null>(null);
	const joinScene = useMeetingLiveScene(ownerId ?? undefined, beforeStart, expanded?.startsWith("join:"));
	const ownerScene = isLive && id && joinScene?.clientRecordingId === id ? joinScene : undefined;
	const systemAudio = useMeetingSystemAudio({
		ownerId: ownerId ?? null,
		meetingId: ownerScene?.meetingId ?? live?.meetingId ?? undefined,
		conversationId: source ?? undefined,
		title: active?.title?.trim() || t("meetingRecorder.panelTitle"),
		enabled: Boolean(isLive && id && !recorder.state.paused),
	});
	// The scene and upload cursor refresh independently. Keep the draft that covers more speech.
	const sceneSummary = ownerScene?.liveSummary;
	const liveSummary =
		sceneSummary && (!live?.liveSummary || sceneSummary.throughMs > live.liveSummary.throughMs)
			? sceneSummary
			: live?.liveSummary;
	const primarySource = ownerScene?.sources.find((item) => item.role === "primary_audio");
	const scenePhotos = useScenePhotos(ownerScene?.meetingId, ownerScene?.photos);
	const sceneMessages = useMessages(ownerScene?.conversationId ?? null);
	const localPhotos = photoArchive && photoArchive.id === scope ? photoArchive.photos : NO_PHOTOS;
	const items = useMemo(() => {
		if (!ownerScene) return undefined;
		const photoBlobs = new Map(scenePhotos);
		for (const photo of localPhotos) photoBlobs.set(photo.id, photo.image);
		const messages = sceneMessages.data?.pages.flatMap((page) => page.items) ?? [];
		const timeline = sceneTimelineItems(ownerScene, photoBlobs, messages);
		const syncedPhotos = new Set(ownerScene.photos?.map((photo) => photo.id));
		for (const photo of localPhotos) {
			if (!syncedPhotos.has(photo.id)) timeline.push({ kind: "photo", id: photo.id, atMs: photo.elapsedMs, photo });
		}
		return timeline;
	}, [ownerScene, localPhotos, sceneMessages.data, scenePhotos]);
	const photos = useMemo(
		() => items?.flatMap((item) => (item.kind === "photo" && item.photo ? [item.photo] : [])) ?? localPhotos,
		[items, localPhotos],
	);
	const stoppedHere =
		joinScene &&
		recorder.state.recordings.some(
			(recording) => recording.id === joinScene.clientRecordingId && recording.state === "ended",
		);
	const joinable = !id && joinScene && joinScene.captureState !== "ended" && !stoppedHere ? joinScene : null;
	const unconfirmed = useUnconfirmedCapture(joinable);
	const stopNotice = useScopedNotice(`meeting-stop-${ownerId}`);
	const joinScope = joinable ? `join:${joinable.meetingId}` : undefined;
	const joinForeground = Boolean(joinable && joinable.conversationId === foregroundConversationId);

	const openRecording = useCallback(() => {
		const target = id ? source : joinable?.conversationId;
		const key = id ? scope : joinScope;
		if (!target || !key) return;
		if (target !== foregroundConversationId) showSource({ id: target });
		setExpanded(key);
	}, [foregroundConversationId, id, source, scope, joinable?.conversationId, joinScope, showSource]);
	useEffect(() => {
		window.addEventListener("yonder-open-recording", openRecording);
		return () => window.removeEventListener("yonder-open-recording", openRecording);
	}, [openRecording]);

	// A second device opens the account's recording as a viewer. Starting its
	// microphone remains a separate action in the joined panel.
	const [request, setRequest] = useState<{ ownerId: string; target: Conversation; checked: boolean }>();
	const blocked = Boolean(interrupted || recorder.busy || recorder.state.activeId);
	function startNew(target: Conversation | undefined) {
		if (!ownerId || !target || request) return;
		if (blocked) {
			if (joinable) openRecording();
			return;
		}
		setRequest({ ownerId, target, checked: !navigator.onLine });
	}
	useEffect(() => {
		if (!request || request.checked || ownerId !== request.ownerId || blocked) return;
		const finish = () => setRequest((current) => (current === request ? { ...request, checked: true } : current));
		const timeout = window.setTimeout(finish, START_CHECK_MS);
		void Promise.resolve(beforeStart.current?.()).then(finish);
		return () => window.clearTimeout(timeout);
	}, [request, ownerId, blocked]);
	useEffect(() => {
		if (!request) return;
		if (ownerId !== request.ownerId || blocked) {
			setRequest(undefined);
			return;
		}
		if (!request.checked) return;
		setRequest(undefined);
		if (joinable) return openRecording();
		showSource(request.target);
		start(request.target);
	}, [request, ownerId, blocked, joinable, openRecording, showSource, start]);
	useEffect(() => {
		if (!scope) seen.current = undefined;
		if (scope && foreground && seen.current !== scope) {
			seen.current = scope;
			setExpanded(scope);
			return;
		}
		setExpanded((previous) => (previous === scope || previous === joinScope ? previous : undefined));
	}, [foreground, scope, joinScope]);

	useEffect(() => {
		if (!ownerId || !id || !scope) return;
		let relevant = true;
		listMeetingPhotos(ownerId, id).then(
			(photos) => {
				if (relevant)
					setPhotoArchive((previous) => ({
						id: scope,
						photos: [
							...new Map(
								[...photos, ...(previous?.id === scope ? previous.photos : [])].map((photo) => [photo.id, photo]),
							).values(),
						],
					}));
			},
			() => {
				if (relevant) setPhotoArchive({ id: scope, photos: [], error: true });
			},
		);
		return () => {
			relevant = false;
		};
	}, [id, ownerId, scope]);

	const collapse = async () => {
		try {
			const media = id ? ownerMediaFinish : joinMediaFinish;
			await media.current?.();
		} catch {
			// The open panel shows the upload failure and its retry action.
			return false;
		}
		setExpanded((current) => (current === expanded ? undefined : current));
		requestAnimationFrame(() => capsule.current?.querySelector("button")?.focus({ preventScroll: true }));
		return true;
	};
	function joinEndConfirm(scene: MeetingLiveCurrent) {
		return (
			<ConfirmDialog
				open={confirmingJoinEnd}
				title={t("meetingRecorder.confirmEndTitle")}
				body={t("meetingRecorder.confirmEndBody")}
				confirmLabel={t("meetingRecorder.stop")}
				cancelLabel={t("meetingRecorder.continue")}
				closeLabel={t("app.close")}
				backLabel={t("app.back")}
				busy={ending}
				error={endError}
				onCancel={() => setConfirmingJoinEnd(false)}
				onConfirm={() => {
					setEnding(true);
					setEndError(undefined);
					void Promise.resolve()
						.then(() => joinMediaFinish.current?.())
						.then(() => backup?.stop(scene.meetingId))
						.then(() => api.setLiveMeetingState(scene.meetingId, { state: "ended" }))
						.then((result) => {
							if (result.stopRequested)
								stopNotice.show({ key: scene.meetingId, text: t("meetingRecorder.waitingForSync") });
							setConfirmingJoinEnd(false);
							setExpanded((current) => (current === joinScope ? undefined : current));
							queryClient.setQueryData?.<MeetingLiveCurrent | null>(keys.meetings.liveScene(), (current) =>
								current?.meetingId === scene.meetingId ? null : current,
							);
							void queryClient.invalidateQueries?.({ queryKey: keys.meetings.liveScene() });
							void queryClient.invalidateQueries?.({ queryKey: keys.meetings.all() });
							void queryClient.invalidateQueries?.({ queryKey: keys.items.all() });
							void queryClient.invalidateQueries?.({ queryKey: keys.messages.latest(scene.conversationId) });
						})
						.catch((cause) => setEndError(cause instanceof Error ? cause.message : t("meetingRecorder.errors.failed")))
						.finally(() => setEnding(false));
				}}
			/>
		);
	}

	function recorderEndConfirm() {
		const excerpt = liveSummary?.body || transcript.at(-1)?.text;
		const coverage = liveSummary?.body
			? t("meetingRecorder.summaryThrough", { time: recordingDuration(liveSummary.throughMs) })
			: t("meetingRecorder.latestTranscript");
		return (
			<ConfirmDialog
				open={confirmingEnd}
				compact
				title={liveSummary?.title.trim() || t("meetingRecorder.confirmEndTitle")}
				body={
					<>
						<span className="meeting-end-duration">
							{recordingDuration(active?.durationMs ?? 0)}
							{excerpt ? ` · ${coverage}` : null}
							{photos.length > 0 ? ` · ${t("meetingRecorder.endPhotos", { count: photos.length })}` : null}
							{ownerScene?.clips?.length
								? ` · ${t("meetingRecorder.endClips", { count: ownerScene.clips.length })}`
								: null}
						</span>
						{excerpt ? <span className="meeting-end-excerpt">{excerpt}</span> : null}
						{(ownerScene?.sources.filter((source) => !source.leftAt).length ?? 0) > 1 ? (
							<span className="block">{t("meetingRecorder.confirmEndBody")}</span>
						) : null}
					</>
				}
				confirmLabel={t("meetingRecorder.stop")}
				cancelLabel={t("meetingRecorder.continue")}
				closeLabel={t("app.close")}
				backLabel={t("app.back")}
				busy={ending}
				error={endError}
				onCancel={() => setConfirmingEnd(false)}
				onConfirm={() => void endRecording()}
			/>
		);
	}

	const requestEnd = () => {
		setEndError(undefined);
		setConfirmingEnd(true);
	};
	const endRecording = async () => {
		if (!id) return;
		setEnding(true);
		setEndError(undefined);
		try {
			try {
				await Promise.all([ownerMediaFinish.current?.(), systemAudio.finish()]);
			} catch (cause) {
				setEndError(cause instanceof CameraDraftError ? cause.message : t("meetingRecorder.media.screenSaveFailed"));
				return;
			}
			if ((await recorder.stop(id)) === false) setEndError(t("meetingRecorder.errors.failed"));
			else setConfirmingEnd(false);
		} catch (cause) {
			setEndError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setEnding(false);
		}
	};

	if (!id || !scope || !active || !ownerId) {
		const recovery =
			!id &&
			interrupted &&
			interrupted.ownerId === ownerId &&
			foregroundConversationId &&
			interrupted.conversationId === foregroundConversationId ? (
				<MeetingRecovery recorder={recorder} recording={interrupted} />
			) : null;
		const backupRecording =
			backup?.active?.state === "recording" && backup.active.backup.meetingId === joinable?.meetingId;
		const joinStatus =
			joinable && !(joinForeground && expanded === joinScope) ? (
				<MeetingJoinCapsule
					backupDurationMs={backupRecording ? backup?.active?.durationMs : undefined}
					scene={joinable}
					unconfirmed={unconfirmed}
					offline={networkOffline}
					onOpen={openRecording}
					capsuleRef={capsule}
				/>
			) : null;
		const joinPanel =
			joinable && joinForeground && expanded === joinScope ? (
				<MeetingJoinPanel
					key={joinable.meetingId}
					scene={joinable}
					unconfirmed={unconfirmed}
					offline={networkOffline}
					onEndRequest={() => {
						setEndError(undefined);
						setConfirmingJoinEnd(true);
					}}
					backup={backup}
					foregroundOnly={backupRecording && recorder.state.foregroundOnly}
					onLocalMediaFinish={registerJoinMediaFinish}
				/>
			) : null;
		return {
			status: recovery ?? joinStatus,
			panel: joinPanel,
			endConfirm: joinable && joinForeground ? joinEndConfirm(joinable) : null,
			recordingPresent: Boolean(joinable && !recovery),
			listeningConversationId:
				!recovery &&
				backupRecording &&
				!networkOffline &&
				!unconfirmed &&
				joinable?.captureState === "recording" &&
				joinable.sources.some((source) => source.role === "primary_audio" && source.leftAt === null)
					? joinable.conversationId
					: undefined,
			cover: fullScreen,
			openKey: joinPanel ? joinScope : undefined,
			collapse,
			start: startNew,
		};
	}
	const paused = Boolean(recorder.state.paused);
	const input = inputStatus(recorder.state);
	async function uploadOwnerClip(clip: Blob, info: ClipInfo) {
		const scene = ownerScene ?? (await api.currentLiveMeeting()).live;
		const primary = scene?.sources.find((item) => item.role === "primary_audio");
		if (
			!active ||
			!scene ||
			scene.clientRecordingId !== id ||
			(live?.meetingId && scene.meetingId !== live.meetingId) ||
			!primary
		)
			throw new Error("live recording source unavailable");
		const saved = await uploadLiveClip({
			progress: info,
			api,
			meetingId: scene.meetingId,
			sourceId: primary.id,
			blob: clip,
			contentType: info.contentType,
			serverAtMs: scene.startedAtMs + Math.max(0, info.startedAtMs - active.startedAt),
			durationMs: info.durationMs,
		});
		queryClient.setQueryData<MeetingLiveCurrent | null>(keys.meetings.liveScene(), (current) =>
			current?.meetingId === scene.meetingId && !current.clips?.some((item) => item.id === saved.id)
				? { ...current, clips: [...(current.clips ?? []), saved] }
				: current,
		);
	}
	const status =
		foreground && expanded === scope ? null : (
			<MeetingRecorderCapsule recorder={recorder} offline={offline} onExpand={openRecording} capsuleRef={capsule} />
		);
	const panel =
		foreground && expanded === scope ? (
			<MeetingRecordingPanel
				contextId={ownerScene?.meetingId ?? live?.meetingId ?? undefined}
				cloudSpeakersAvailable={
					live?.cloudSpeakersAvailable === true && !offline && (!ownerScene || ownerScene.meetingId === live.meetingId)
				}
				title={active.title?.trim() || t("meetingRecorder.panelTitle")}
				durationMs={active.durationMs}
				micPicker={recorder ? <MeetingMicrophonePicker compact recorder={recorder} recordingId={active.id} /> : null}
				systemAudio={
					isLive && systemAudio.supported
						? {
								supported: systemAudio.supported,
								active: systemAudio.active,
								busy: systemAudio.busy,
								error: systemAudio.error,
								onToggle: () => void systemAudio.toggle(),
							}
						: undefined
				}
				paused={paused}
				audioLevel={recorder.state.audioLevel}
				input={input}
				foregroundOnly={recorder.state.foregroundOnly}
				sources={ownerScene?.sources ?? []}
				currentSourceId={primarySource?.id}
				busy={recorder.busy}
				transcript={transcript}
				photos={photos}
				items={items}
				offline={offline}
				previewError={previewError}
				onCollapse={collapse}
				liveSummary={liveSummary}
				liveSummaryState={
					ownerScene?.liveSummaryState ??
					live?.liveSummaryState ??
					(live?.previewEnabled === false ? "disabled" : undefined)
				}
				photoArchiveError={photoArchive?.id === scope && photoArchive.error}
				onEndRequest={requestEnd}
				onClip={isLive ? uploadOwnerClip : undefined}
				onRemoveMedia={async (kind, mediaId) => {
					await removeRecordingMedia(
						api,
						queryClient,
						ownerScene?.meetingId ?? live?.meetingId ?? undefined,
						kind,
						mediaId,
						{ ownerId, recordingId: id },
					);
					if (kind === "photo")
						setPhotoArchive((previous) =>
							previous && previous.id === scope
								? { ...previous, photos: previous.photos.filter((photo) => photo.id !== mediaId) }
								: previous,
						);
				}}
				onLocalMediaFinish={registerOwnerMediaFinish}
				onPhoto={async (image, elapsedMs) => {
					const photo = await archiveMeetingPhoto(ownerId, id, elapsedMs, image);
					setPhotoArchive((previous) => ({
						id: scope,
						photos: [...(previous?.id === scope ? previous.photos : []), photo],
					}));
				}}
			/>
		) : null;
	return {
		status,
		panel,
		endConfirm: recorderEndConfirm(),
		recordingPresent: true,
		listeningConversationId:
			active.state === "recording" && !paused && !offline && (!input || input === "inputFallback")
				? (source ?? undefined)
				: undefined,
		cover: fullScreen,
		openKey: foreground && expanded === scope ? scope : undefined,
		collapse,
		start: (target: Conversation | undefined) => {
			if (foreground && target?.id === source) setExpanded(scope);
		},
	};
}

function MeetingRecovery({
	recorder,
	recording,
}: {
	recorder: MeetingRecorderController;
	recording: MeetingRecording;
}) {
	const { t } = useTranslation();
	let help = "recoverHelp";
	if (recording.error === "input_disconnected")
		help = recorder.state.inputSelectionSupported ? "microphoneDisconnected" : "microphoneInterrupted";
	return (
		<section className="meeting-recovery" aria-label={t("meetingRecorder.interrupted")}>
			<strong>
				{t("meetingRecorder.interrupted")} · {recordingDuration(recording.savedDurationMs)}
			</strong>
			<p>{t(`meetingRecorder.${help}`)}</p>
			<div>
				<MeetingMicrophonePicker recorder={recorder} recordingId={recording.id} />
				{recorder.resume ? (
					<button
						type="button"
						className="meeting-recording-button"
						disabled={recorder.busy}
						onClick={() => void recorder.resume?.(recording.id)}
					>
						{t("meetingRecorder.resume")}
					</button>
				) : null}
				<button
					type="button"
					className="meeting-recording-button meeting-recording-stop"
					disabled={recorder.busy}
					onClick={() => void recorder.stop(recording.id)}
				>
					{t("meetingRecorder.stop")}
				</button>
			</div>
		</section>
	);
}
