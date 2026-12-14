import { Mic, Pause, Play, Square, TriangleAlert } from "lucide-react";
import type { Ref } from "react";
import { useTranslation } from "react-i18next";
import { resumeDeadline, useResumableMeeting } from "./meeting-resume.ts";
import type { MeetingRecorderController, MeetingRecorderState } from "./types.ts";
import "./meeting-recorder.css";

export type InputStatus = "inputRecovering" | "audioSilent" | "inputFallback";

export function inputStatus(state: MeetingRecorderState): InputStatus | undefined {
	if (!state.activeId || state.paused) return;
	if (state.inputRecovering) return "inputRecovering";
	if (state.audioSilent) return "audioSilent";
	if (state.inputFallback) return "inputFallback";
}

export function recordingDuration(ms: number): string {
	const seconds = Math.floor(Math.max(0, ms) / 1000);
	return [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
		.map((part) => String(part).padStart(2, "0"))
		.join(":");
}

export function MeetingRecorderCapsule({
	recorder,
	offline,
	onExpand,
	capsuleRef,
}: {
	recorder: MeetingRecorderController;
	offline?: boolean;
	onExpand?: () => void;
	capsuleRef?: Ref<HTMLElement> | undefined;
}) {
	const { t } = useTranslation();
	const { activeId, recordings } = recorder.state;
	const active = recordings.find((item) => item.id === activeId);
	const interrupted = useResumableMeeting(active ? [] : recordings);
	const { resume } = recorder;
	// A recording cut short by a restart or a closed page can be continued for a while; the capsule
	// then offers Continue and End instead of the live readout.
	if (!active && interrupted) {
		const minutes = Math.max(1, Math.ceil(((resumeDeadline(interrupted) ?? 0) - Date.now()) / 60_000));
		return (
			<div className="meeting-capsule-stack">
				<section className="meeting-capsule" aria-label={t("meetingRecorder.interruptedCapsule")}>
					<div className="meeting-capsule-readout">
						<output aria-label={t("meetingRecorder.elapsed")} aria-live="off">
							{recordingDuration(interrupted.savedDurationMs)}
						</output>
						<span className="meeting-capsule-caption">{t("meetingRecorder.interrupted")}</span>
					</div>
					<button
						type="button"
						className="meeting-capsule-control"
						aria-label={t("meetingRecorder.continue")}
						disabled={recorder.busy || !resume}
						onClick={() => void resume?.(interrupted.id)}
					>
						<Play size={16} fill="currentColor" aria-hidden="true" />
					</button>
					<button
						type="button"
						className="meeting-capsule-control"
						aria-label={t("meetingRecorder.finish")}
						disabled={recorder.busy}
						onClick={() => void recorder.stop(interrupted.id)}
					>
						<Square size={12} fill="currentColor" aria-hidden="true" />
					</button>
				</section>
				<p className="meeting-capsule-notice" role="status">
					{t("meetingRecorder.interruptedHint", { minutes })}
				</p>
			</div>
		);
	}
	if (!active || !onExpand) return null;
	const input = inputStatus(recorder.state);
	return (
		<RecordingIndicator
			durationMs={active.durationMs}
			paused={Boolean(recorder.state.paused)}
			offline={Boolean(offline)}
			input={input}
			label={t(
				input
					? `meetingRecorder.${input}`
					: recorder.state.paused
						? "meetingRecorder.paused"
						: offline
							? "meetingRecorder.offlineLive"
							: "meetingRecorder.recording",
			)}
			onOpen={onExpand}
			capsuleRef={capsuleRef}
		/>
	);
}

export function RecordingIndicator({
	durationMs,
	paused,
	offline,
	input,
	label,
	onOpen,
	capsuleRef,
}: {
	durationMs: number;
	paused?: boolean;
	offline?: boolean;
	input?: InputStatus | undefined;
	label: string;
	onOpen: () => void;
	capsuleRef?: Ref<HTMLElement> | undefined;
}) {
	const { t } = useTranslation();
	const duration = recordingDuration(durationMs).replace(/^00:/, "");
	return (
		<section
			ref={capsuleRef}
			className="meeting-capsule meeting-indicator"
			data-paused={paused || undefined}
			data-offline={offline || undefined}
			data-input={input}
			aria-label={label}
		>
			<button
				type="button"
				className="meeting-capsule-expand"
				onClick={onOpen}
				title={label}
				aria-label={t("meetingRecorder.expand")}
				aria-description={label}
				aria-haspopup="dialog"
			>
				{paused ? (
					<Pause size={12} fill="currentColor" aria-hidden="true" />
				) : input === "inputFallback" ? (
					<Mic size={14} aria-hidden="true" />
				) : input ? (
					<TriangleAlert size={14} aria-hidden="true" />
				) : (
					<span className="meeting-recording-dot" aria-hidden="true" />
				)}
				<span className="meeting-indicator-state" aria-live="polite">
					{t(
						paused
							? "meetingRecorder.timerPaused"
							: input
								? `meetingRecorder.inputShort.${input}`
								: offline
									? "meetingRecorder.timerOffline"
									: "meetingRecorder.listening",
					)}
				</span>
				<output aria-label={t("meetingRecorder.elapsed")} aria-live="off">
					{duration}
				</output>
			</button>
		</section>
	);
}
