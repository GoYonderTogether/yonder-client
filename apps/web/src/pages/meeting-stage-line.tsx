import type { MeetingRecord } from "@yonder/protocol";
import { useTranslation } from "react-i18next";

type StageInput = Pick<MeetingRecord, "status" | "progress" | "segments" | "failedStage">;
export function meetingStage(meeting: StageInput) {
	const { status, progress, segments, failedStage } = meeting;
	if (
		status === "transcribing" &&
		progress &&
		progress.totalBatches > 0 &&
		progress.completedBatches < progress.totalBatches &&
		progress.percent < 100
	) {
		return { kind: "batches", ...progress } as const;
	}
	if (status === "uploading" && segments.length && segments.every((segment) => !segment.uploaded)) {
		return { kind: "stage", key: "meetingRecorder.progressStage.local" } as const;
	}
	if (status === "summarizing" || status === "completed") {
		return {
			kind: "stage",
			key: `meetingRecorder.progressStage.${status === "summarizing" ? "summary" : "completed"}`,
		} as const;
	}
	if ((status === "unknown" || status === "failed") && failedStage) {
		return { kind: "failed", status, step: failedStage === "summary" ? "summaryStep" : failedStage } as const;
	}
	return { kind: "stage", key: `meetingRecorder.processing.${status}` } as const;
}

export function MeetingStageLine({ meeting }: { meeting: StageInput }) {
	const { t } = useTranslation();
	const stage = meetingStage(meeting);
	const title =
		stage.kind === "batches"
			? t("meetingRecorder.transcriptProgress", {
					completed: stage.completedBatches,
					total: stage.totalBatches,
					percent: stage.percent,
				})
			: stage.kind === "failed"
				? t(`meetingRecorder.progressStage.${stage.status}`, {
						stage: t(`meetingRecorder.progressStage.${stage.step}`),
					})
				: t(stage.key);
	return (
		<span
			data-meeting-processing={meeting.status}
			role="status"
			className="text-caption tabular-nums text-[var(--color-text-secondary)]"
		>
			{title}
		</span>
	);
}
