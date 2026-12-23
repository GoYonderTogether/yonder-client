// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import type { Ref } from "react";
import { useImperativeHandle } from "react";
import { expect, test, vi } from "vitest";
import { TimelineRecording } from "./timeline-recording.tsx";

const seekTo = vi.fn();
const main = "00:00:03.000–00:00:04.000 归属待确认：甲";
const data = {
	segments: [{ durationMs: 5000 }],
	transcript: `${main}\n00:00:03.000–00:00:04.000 归属待确认：[Aux] 乙`,
	batches: [{ state: "completed", text: main }],
	audioRetained: true,
};
const query = { data, isFetchedAfterMount: false, isError: false };
vi.mock("@yonder/ui-data", () => ({
	useMeeting: () => query,
	usePerson: () => ({ id: "owner" }),
	meetingAccessLost: () => false,
}));
vi.mock("../../item-meeting-audio.tsx", () => ({
	MeetingAudio({ ref }: { ref: Ref<{ seekTo: (ms: number) => void }> }) {
		useImperativeHandle(ref, () => ({ seekTo }));
		return null;
	},
}));

test("only primary excerpts seek primary audio at the shared time", () => {
	const view = render(<TimelineRecording id="test" />);
	expect(view.container).toBeEmptyDOMElement();
	query.isFetchedAfterMount = true;
	view.rerender(<TimelineRecording id="test" />);
	fireEvent.click(view.getByText("[Aux] 乙"));
	expect(seekTo).not.toHaveBeenCalled();
	fireEvent.click(view.getByText("甲"));
	expect(seekTo).toHaveBeenCalledWith(3000);

	data.audioRetained = false;
	view.rerender(<TimelineRecording id="test" />);
	fireEvent.click(view.getByText("甲"));
	expect(seekTo).toHaveBeenCalledTimes(1);
	query.isError = true;
	view.rerender(<TimelineRecording id="test" />);
	expect(view.container).toBeEmptyDOMElement();
});
