import type { Conversation } from "@yonder/protocol";
import { useEffect, useEffectEvent } from "react";
import { listenForTrayMainAction, type TrayMainAction } from "../lib/tray-bridge.ts";

type Session = {
	recorder: {
		state: { activeId: string | null; paused?: boolean };
		stop: (recordingId: string) => Promise<boolean>;
		pause?: ((recordingId: string) => Promise<void>) | undefined;
		resume?: ((recordingId: string) => Promise<void>) | undefined;
	};
	active?: { id: string } | undefined;
	backup?: { active?: { id: string } | undefined } | undefined;
	interrupted?: unknown;
	start: (target: Conversation | undefined) => void;
};

/**
 * The four recording actions the tray panel forwards (FLOATING-LAYER 7.3). They run here, in the main
 * window, because that is where the recorder lives. The panel already confirmed 「结束录音」, so
 * stopping goes straight to the recorder; nothing navigates or raises a dialog.
 */
export function useTrayRecordingActions(target: Conversation | undefined, session: Session) {
	const handle = useEffectEvent((action: TrayMainAction) => {
		const { recorder } = session;
		const active = session.active ?? session.backup?.active;
		const paused = Boolean(recorder.state.paused);
		if (action === "recording-start") {
			// Same gate as the in-app start: a direct main Bot chat, nothing in progress. The start itself
			// keeps its own checks and reports a failure (e.g. a denied microphone) through the app notice.
			if (!target || active || session.interrupted) return;
			session.start(target);
			return;
		}
		if (!active) return;
		if (action === "recording-stop") {
			void recorder.stop(active.id);
			return;
		}
		if (!session.active) return;
		if (action === "recording-pause" && !paused) {
			void recorder.pause?.(active.id);
			return;
		}
		if (action === "recording-resume" && paused) {
			void recorder.resume?.(active.id);
		}
	});
	useEffect(() => {
		let disposed = false;
		let cleanup: (() => void) | undefined;
		void listenForTrayMainAction((action) => {
			// Only the recording actions belong to this hook; settings and updates are the router's.
			if (action.startsWith("recording-")) handle(action);
		})
			.then((stop) => {
				if (disposed) stop();
				else cleanup = stop;
			})
			.catch(() => {});
		return () => {
			disposed = true;
			cleanup?.();
		};
	}, []);
}
