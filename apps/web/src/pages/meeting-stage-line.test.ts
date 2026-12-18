import { expect, test } from "vitest";
import { meetingStage } from "./meeting-stage-line.tsx";

const progress = { completedBatches: 2, totalBatches: 4, percent: 50 };
const segments = [{ index: 0, durationMs: 2500, byteLength: 42, uploaded: true }];
test("transcription claims only measured progress", () => {
	expect(meetingStage({ status: "transcribing", progress, segments, failedStage: null })).toMatchObject({
		kind: "batches",
		percent: 50,
	});
	expect(
		meetingStage({ status: "transcribing", progress: { ...progress, totalBatches: 0 }, segments, failedStage: null }),
	).toMatchObject({ kind: "stage", key: "meetingRecorder.processing.transcribing" });
});
test("the final summary has a stage, not a transcription percent", () => {
	expect(meetingStage({ status: "summarizing", progress, segments, failedStage: null })).toEqual({
		kind: "stage",
		key: "meetingRecorder.progressStage.summary",
	});
});
test("an uncertain or failed result identifies which stage was affected", () => {
	expect(meetingStage({ status: "unknown", progress, segments, failedStage: "delivery" })).toEqual({
		kind: "failed",
		status: "unknown",
		step: "delivery",
	});
});
