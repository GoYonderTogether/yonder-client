import { createContext, type ReactNode, useContext, useEffect } from "react";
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

/**
 * Puts the live recording panel into the shell's side page while it is open (DESIGN 3.1) and takes
 * it out when it closes. The panel is the same body a desktop shows beside the chat and a mid-size
 * window shows over it. On a phone the shell's own side page is already the full-screen page, so
 * the same mechanism covers all three without a second layer type.
 */
export function useRecordingSidePage(layers: DetailTabs, open: boolean) {
	const visible = open;
	// The tab is opened and closed through the layers' own refs so the effect depends only on
	// whether the panel is open, not on a fresh function identity each render.
	const { open: openLayer, remove } = layers;
	useEffect(() => {
		if (!visible) {
			remove([RECORDING_PAGE_KEY], false);
			return;
		}
		// The tab's cover flag is read from the frame on every render, so a width change that flips it
		// takes effect without closing and reopening the panel; only a real open/close reruns this.
		openLayer({ kind: "recording" });
	}, [visible, openLayer, remove]);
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
	useRecordingSidePage(layers, Boolean(surface.panel));
	return { surface };
}
