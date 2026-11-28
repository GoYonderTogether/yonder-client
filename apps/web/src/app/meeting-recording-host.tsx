import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useMeetingRecordingSurface } from "./meeting-recording-surface.tsx";
import type { DetailTabs } from "./use-detail-tabs.ts";
import { useMediaQuery } from "./use-media-query.ts";

/** The one side page that hosts the live recording panel while a panel is open. */
export const RECORDING_PAGE_KEY = "recording:live";

const MeetingPanelContext = createContext<ReactNode>(null);
export const MeetingPanelProvider = MeetingPanelContext.Provider;

/**
 * The recording side page's body. The shell stores a tab's value once, so the page reads the live
 * panel from this context on every render instead of holding a snapshot of it.
 */
export function MeetingPanelSlot() {
	return <>{useContext(MeetingPanelContext)}</>;
}

export interface RecordingPanel {
	content: ReactNode;
	/** Below 960 px the panel covers the chat like another side page; at ≥960 it shares the window. */
	cover: boolean;
}

/**
 * Puts the live recording panel into the shell's side page while it is open (DESIGN 3.1) and takes
 * it out when it closes. The panel is the same body a desktop shows beside the chat and a mid-size
 * window shows over it; on a phone the surface keeps its own full-screen dialog instead, because a
 * side page would leave the chat underneath reachable by gesture.
 */
export function useRecordingSidePage(layers: DetailTabs, open: boolean, phone: boolean) {
	const visible = open && !phone;
	// The tab is opened and closed through the layers' own refs so the effect depends only on
	// whether the panel is open, not on a fresh function identity each render.
	const { open: openLayer, remove } = layers;
	useEffect(() => {
		if (!visible) {
			remove([RECORDING_PAGE_KEY], false);
			return;
		}
		openLayer({ kind: "recording" });
	}, [visible, openLayer, remove]);
}
/**
 * The phone's home for the recording panel (DESIGN 3.1): the full-screen `<dialog>` the panel has
 * always been, so dismissal goes through the system Back and the page beneath is inert. The panel
 * closes itself through its own collapse, which removes the children; this shell only draws the
 * layer.
 */
export function RecordingDialog({ children }: { children: ReactNode }) {
	const dialog = useRef<HTMLDialogElement>(null);
	const { t } = useTranslation();
	useLayoutEffect(() => {
		const node = dialog.current;
		if (!node) return;
		if (typeof node.showModal === "function") node.showModal();
		else node.setAttribute("open", "");
		return () => {
			if (node.open && typeof node.close === "function") node.close();
		};
	}, []);
	return (
		<dialog ref={dialog} aria-label={t("meetingRecorder.liveTitle")} className="meeting-recording-dialog">
			{children}
		</dialog>
	);
}

/** Below 60rem the recording side page covers the chat, like any other side page there. */
export function useRecordingCover(): boolean {
	return !useMediaQuery("(min-width: 60rem)");
}

/**
 * One call that wires the recording surface into the frame: it runs the surface, opens or closes its
 * side page, and reports whether the phone's full-screen layer is the current home. Keeping it here
 * leaves the frame itself about layout rather than about recording.
 */
export function useRecordingInFrame({
	layers,
	ownerId,
	foregroundConversationId,
	session,
	showSource,
	onSendMessage,
}: {
	layers: DetailTabs;
	ownerId: string | null;
	foregroundConversationId: string | undefined;
	session: Parameters<typeof useMeetingRecordingSurface>[2];
	showSource: Parameters<typeof useMeetingRecordingSurface>[3];
	onSendMessage: (text: string) => Promise<void>;
}) {
	const fullScreen = !useMediaQuery("(min-width: 40rem)");
	const surface = useMeetingRecordingSurface(ownerId, foregroundConversationId, session, showSource, {
		fullScreen,
		onSendMessage,
	});
	useRecordingSidePage(layers, Boolean(surface.panel), fullScreen);
	return { surface, fullScreen };
}
