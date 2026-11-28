import {
	MeetingRecorderCapsule,
	type MeetingRecorderController,
	type MeetingRecording,
	recordingDuration,
} from "@yonder/feature-meetings";
import type { Conversation, MeetingLiveCurrent } from "@yonder/protocol";
import { useMessages } from "@yonder/ui-data";
import { Mic } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { archiveMeetingPhoto, listMeetingPhotos, type MeetingPhoto } from "../lib/meeting-photos.ts";
import { liveTranscriptEntries } from "./live-transcript.ts";
import { sceneTimelineItems, useMeetingLiveScene, useScenePhotos } from "./meeting-live-scene.ts";
import { MeetingRecordingPanel } from "./meeting-recording-panel.tsx";
import { MAIN_BOT_PATH } from "./use-phone-tabs.ts";
import "./meeting-recording-surface.css";

export interface LiveMeetingCaption {
	recordingId: string;
	conversationId: string;
	segmentIndex: number;
	startMs?: number;
	text: string;
	isFinal: boolean;
}
interface LiveMeetingView {
	caption: LiveMeetingCaption | null;
	transcript: string;
	offline: boolean;
	asrErrorCode?: string | null;
	syncFailed?: boolean;
}
const NO_PHOTOS: MeetingPhoto[] = [];
/** The key this panel uses when a device opens it without a recording of its own. */
const JOIN_SCOPE = "join";

type Session = {
	recorder: MeetingRecorderController;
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
	/** The key the panel is open under — the recording scope, or the join scope. */
	openKey: string | undefined;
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
	{ active, interrupted, recorder, live, start }: Session,
	showSource: (target: Conversation) => void,
	options: { fullScreen: boolean; onSendMessage?: (text: string) => Promise<void> },
): RecordingSurface {
	const { t } = useTranslation();
	const { fullScreen, onSendMessage } = options;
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
	const [photoArchive, setPhotoArchive] = useState<{ id: string; photos: MeetingPhoto[]; error?: boolean }>();
	const caption = live?.caption;
	const latest = isLive && caption && caption.recordingId === id && caption.conversationId === source ? caption : null;
	const original = latest ? (live?.transcript ?? "") : "";
	const transcript = useMemo(() => liveTranscriptEntries(original), [original]);
	const asrUnavailable = isLive && Boolean(live?.asrErrorCode || live?.syncFailed);

	// The account's recording in progress, so a device that did not start it can join (DESIGN 3.3).
	const joinScene = useMeetingLiveScene(!id ? foregroundConversationId : undefined);
	const joinable = !id && joinScene && joinScene.conversationId === foregroundConversationId ? joinScene : null;

	function startNew(target: Conversation | undefined) {
		if (!ownerId || !target || active || interrupted || recorder.busy) return;
		showSource(target);
		start(target);
	}
	useEffect(() => {
		if (id === undefined) seen.current = undefined;
		if (!foreground) {
			setExpanded(undefined);
			return;
		}
		if (seen.current === scope) return;
		seen.current = scope;
		setExpanded(scope);
	}, [id, foreground, scope]);
	useEffect(() => {
		if (!joinable) setExpanded((previous) => (previous === JOIN_SCOPE ? undefined : previous));
	}, [joinable]);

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

	const collapse = () => {
		setExpanded(undefined);
		requestAnimationFrame(() => capsule.current?.querySelector("button")?.focus({ preventScroll: true }));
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
		const joinStatus = joinable ? (
			<MeetingJoinCapsule scene={joinable} onOpen={() => setExpanded(JOIN_SCOPE)} hidden={expanded === JOIN_SCOPE} />
		) : null;
		const joinPanel =
			joinable && expanded === JOIN_SCOPE ? (
				<MeetingJoinPanel
					scene={joinable}
					offline={offline}
					onCollapse={collapse}
					onSendMessage={onSendMessage}
					showComposer={fullScreen}
				/>
			) : null;
		return {
			status: recovery ?? joinStatus,
			panel: joinPanel,
			openKey: joinable && expanded === JOIN_SCOPE ? JOIN_SCOPE : undefined,
			start: startNew,
		};
	}
	const photos = photoArchive?.id === scope ? photoArchive.photos : NO_PHOTOS;
	const paused = Boolean(recorder.state.paused);
	const status = (
		<MeetingRecorderCapsule
			recorder={recorder}
			caption={foreground ? transcript.at(-1)?.text : undefined}
			offline={foreground && offline}
			live={foreground && isLive}
			hiddenWhileExpanded={foreground && expanded === scope}
			onExpand={foreground ? () => setExpanded(scope) : undefined}
			capsuleRef={capsule}
		/>
	);
	const panel =
		foreground && expanded === scope ? (
			<MeetingRecordingPanel
				title={active.title?.trim() || t(isLive ? "meetingRecorder.liveTitle" : "meetingRecorder.name")}
				durationMs={active.durationMs}
				paused={paused}
				audioLevel={recorder.state.audioLevel}
				sources={[
					{
						id: `${id}:audio`,
						deviceId: id,
						deviceName: deviceShortName(),
						role: "primary_audio",
						joinedAt: active.startedAt,
						leftAt: null,
						clockOffsetMs: 0,
					},
				]}
				currentSourceId={`${id}:audio`}
				transcript={transcript}
				photos={photos}
				offline={offline}
				asrUnavailable={asrUnavailable}
				photoArchiveError={photoArchive?.id === scope && photoArchive.error}
				collapseLabel={t("meetingRecorder.collapse")}
				onCollapse={collapse}
				onStop={async () => {
					await recorder.stop(id);
				}}
				onPhoto={async (image, elapsedMs) => {
					const photo = await archiveMeetingPhoto(ownerId, id, elapsedMs, image);
					setPhotoArchive((previous) => ({
						id: scope,
						photos: [...(previous?.id === scope ? previous.photos : []), photo],
					}));
				}}
				onSendMessage={onSendMessage}
				showComposer={fullScreen}
			/>
		) : null;
	return {
		status,
		panel,
		openKey: foreground && expanded === scope ? scope : undefined,
		start: (target: Conversation | undefined) => {
			if (foreground && target?.id === source) setExpanded(scope);
		},
	};
}

/** The short name a device shows on its own dots: the platform family, never an invented person. */
function deviceShortName() {
	if (typeof navigator === "undefined") return "网页";
	return /iPhone|iPad|iPod/i.test(navigator.userAgent)
		? "iPhone"
		: /Android/i.test(navigator.userAgent)
			? "Android"
			: /Macintosh|Mac OS X/i.test(navigator.userAgent)
				? "Mac"
				: "网页";
}

function MeetingRecovery({
	recorder,
	recording,
}: {
	recorder: MeetingRecorderController;
	recording: MeetingRecording;
}) {
	const { t } = useTranslation();
	return (
		<section className="meeting-recovery" aria-label={t("meetingRecorder.interrupted")}>
			<strong>
				{t("meetingRecorder.interrupted")} · {recordingDuration(recording.savedDurationMs)}
			</strong>
			<p>{t("meetingRecorder.recoverHelp")}</p>
			<div>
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

/**
 * The panel a joined device sees: the same body, with the recording's transcript, the photos and
 * clips other devices added, and the chat lines sent while it ran, all on the server clock. This
 * device's own role is viewer until the person taps to record or to take photos.
 */
function MeetingJoinPanel({
	scene,
	offline,
	onCollapse,
	onSendMessage,
	showComposer,
}: {
	scene: MeetingLiveCurrent;
	offline: boolean;
	onCollapse: () => void;
	onSendMessage?: ((text: string) => Promise<void>) | undefined;
	showComposer: boolean;
}) {
	const { t } = useTranslation();
	const photos = useScenePhotos(scene.meetingId, scene.photos);
	const messages = useMessages(scene.conversationId);
	const items = useMemo(
		() => sceneTimelineItems(scene, photos, messages.data?.pages.flatMap((page) => page.items) ?? []),
		[scene, photos, messages.data],
	);
	const transcript = useMemo(() => liveTranscriptEntries(scene.transcript ?? ""), [scene.transcript]);
	return (
		<MeetingRecordingPanel
			title={scene.title?.trim() || t("meetingRecorder.liveTitle")}
			durationMs={Math.max(0, Date.now() - scene.startedAtMs)}
			paused={scene.captureState === "paused"}
			sources={scene.sources}
			currentSourceId={scene.sources.find((item) => item.role === "viewer")?.id ?? null}
			transcript={transcript}
			photos={NO_PHOTOS}
			items={items}
			offline={offline}
			asrUnavailable={false}
			collapseLabel={t("meetingRecorder.collapse")}
			onCollapse={onCollapse}
			onStop={async () => undefined}
			onPhoto={async () => undefined}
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
