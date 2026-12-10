import { type ContextType, createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { PendingRecordingsContext } from "../../app/pending-recordings.ts";
import type { DetailTabs } from "../../app/use-detail-tabs.ts";
import { useMediaQuery } from "../../app/use-media-query.ts";
import { isDesktopShell } from "../../lib/platform.ts";
import { publishTrayRecording } from "../../lib/tray-bridge.ts";
import { useMeetingRecordingSurface } from "./meeting-recording-surface.tsx";

/** The one side page that hosts the live recording panel while a panel is open. */
export const RECORDING_PAGE_KEY = "recording:live";

const MeetingPanelContext = createContext<ReactNode>(null);
export function MeetingPanelProvider({
	value,
	pending,
	children,
}: {
	value: ReactNode;
	pending?: ContextType<typeof PendingRecordingsContext> | undefined;
	children: ReactNode;
}) {
	return (
		<MeetingPanelContext value={value}>
			{pending ? <PendingRecordingsContext value={pending}>{children}</PendingRecordingsContext> : children}
		</MeetingPanelContext>
	);
}

/**
 * The recording side page's body. The shell stores a tab's value once, so the page reads the live
 * panel from this context on every render instead of holding a snapshot of it.
 */
export function MeetingPanelSlot() {
	return <>{useContext(MeetingPanelContext)}</>;
}

/**
 * Puts the live recording panel into the shell's side page while it is open (DESIGN 3.1) and takes
 * it out when it closes. The panel is the same body a desktop shows beside the chat and a mid-size
 * window shows over it. On a phone the shell's own side page is already the full-screen page, so
 * the same mechanism covers all three without a second layer type.
 */
export function useRecordingSidePage(layers: DetailTabs, open: boolean, recordingPresent: boolean) {
	const { open: openLayer, remove, removeEverywhere, scopeKey } = layers;
	const openScope = useRef<string | null | undefined>(undefined);
	openScope.current = layers.tabs.some((tab) => tab.key === RECORDING_PAGE_KEY) ? scopeKey : undefined;
	useLayoutEffect(() => {
		if (!recordingPresent) {
			removeEverywhere([RECORDING_PAGE_KEY]);
			return;
		}
		if (!open) {
			remove([RECORDING_PAGE_KEY], false);
			return;
		}
		if (openScope.current !== scopeKey) openLayer({ kind: "recording" });
	}, [open, openLayer, recordingPresent, remove, removeEverywhere, scopeKey]);
}

/**
 * One call that wires the recording surface into the frame: it runs the surface, opens or closes its
 * side page, and reports whether the phone's full-screen layer is the current home. Keeping it here
 * leaves the frame itself about layout rather than about recording.
 */
/**
 * Whether the recording side page covers the chat instead of sharing the window: DESIGN 3.1 puts
 * the shared side page at ≥ 960 px (60rem) and the covering side page between 640 and 960.
 */
export function useRecordingCover(): boolean {
	return !useMediaQuery("(min-width: 60rem)");
}

export function useRecordingInFrame({
	layers,
	ownerId,
	foregroundConversationId,
	target,
	session,
	showSource,
	onSendMessage,
}: {
	layers: DetailTabs;
	ownerId: string | null;
	foregroundConversationId: string | undefined;
	/** The main Bot conversation the tray's 「开始录音」 records into. */
	target: string | undefined;
	session: Parameters<typeof useMeetingRecordingSurface>[2];
	showSource: Parameters<typeof useMeetingRecordingSurface>[3];
	onSendMessage: (text: string) => Promise<void>;
}) {
	const fullScreen = !useMediaQuery("(min-width: 40rem)");
	const surface = useMeetingRecordingSurface(ownerId, foregroundConversationId, session, showSource, {
		fullScreen,
		onSendMessage,
	});
	useRecordingSidePage(layers, Boolean(surface.panel), surface.recordingPresent);
	useRecordingSystemStatus(session, ownerId, target);
	return { surface };
}

/**
 * Mirrors the active recording into the two system entry points a browser or the desktop shell can
 * offer: the page title's `● mm:ss` prefix and the macOS menu-bar title / tray panel card. Both read
 * the same seconds so they never disagree, and both clear when the recording ends, pauses, or the
 * frame goes away. iOS Live Activities and Android Live Updates are the native apps' job.
 */
// Kept beside the hook so the page title and the tray read the same `mm:ss` / `h:mm:ss` text as the
// menu bar; the panel uses the fuller `recordingDuration` from the meetings package.
function shortDuration(ms: number): string {
	const total = Math.floor(Math.max(0, ms) / 1000);
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const seconds = total % 60;
	const pad = (value: number) => String(value).padStart(2, "0");
	return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

function useRecordingSystemStatus(
	session: Parameters<typeof useMeetingRecordingSurface>[2],
	ownerId: string | null,
	target: string | undefined,
) {
	const { recorder, interrupted } = session;
	const active = recorder.state.recordings.find((recording) => recording.id === recorder.state.activeId);
	const activeId = active?.id;
	const elapsedMs = active?.durationMs;
	const paused = Boolean(recorder.state.paused);
	const running = Boolean(activeId) && !paused;
	const canPause = Boolean(recorder.state.pauseSupported && !active?.backup);

	// One effect owns the title. It restores the page's own title on pause, end, or unmount.
	useEffect(() => {
		if (!activeId || elapsedMs === undefined || !running) return;
		const original = document.title;
		const update = () => {
			document.title = `● ${shortDuration(elapsedMs)} ${original}`;
		};
		update();
		return () => {
			document.title = original;
		};
	}, [activeId, elapsedMs, running]);

	// The tray only exists in the desktop shell; elsewhere the publish is a no-op. An inactive state is
	// published too so the panel can offer 「开始录音」; without an owner there is no card at all. The
	// start conditions are part of the same effect so the card cannot lag the recorder by a render.
	useEffect(() => {
		if (!isDesktopShell()) return;
		const canStart = Boolean(
			ownerId && target && !activeId && !interrupted && recorder.ready && recorder.state.supported && !recorder.busy,
		);
		if (!ownerId) {
			publishTrayRecording(null);
			return;
		}
		publishTrayRecording(
			activeId && elapsedMs !== undefined
				? { active: true, paused, elapsedMs, canStart, canPause }
				: { active: false, paused: false, elapsedMs: 0, canStart, canPause },
		);
	}, [
		ownerId,
		target,
		activeId,
		interrupted,
		elapsedMs,
		paused,
		canPause,
		recorder.ready,
		recorder.busy,
		recorder.state.supported,
	]);

	useEffect(() => () => publishTrayRecording(null), []);
}
