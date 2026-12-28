// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { MeetingRecord, PersonalRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RecallDetail } from "./recall-detail.tsx";
import { dayBound, dayOf, foldSteps, periodStart } from "./recall-model.ts";
import { places, project } from "./recall-projection.ts";
import { markers, RecallRecording } from "./recall-recording.tsx";
import { RecallView } from "./recall-view.tsx";

const calls = vi.hoisted(() => ({
	records: [] as PersonalRecord[],
	query: vi.fn(),
	pageCount: 1,
	more: false,
	next: vi.fn(),
	meeting: null as Partial<MeetingRecord> | null,
	draft: vi.fn(),
	original: vi.fn(),
}));
vi.mock("./records-api.ts", () => ({
	useRecordActions: () => ({ change: { isPending: false, mutate: vi.fn() } }),
	useRecords: (q: unknown) => {
		calls.query(q);
		return {
			records: calls.records,
			hasNextPage: calls.more,
			data: { pages: Array(calls.pageCount) },
			fetchNextPage: calls.next,
		};
	},
}));
vi.mock("@yonder/ui-data", () => ({
	useBot: () => ({ id: "agent" }),
	useConversations: () => ({ data: { items: [{ id: "main", isPrimary: true }] } }),
	useMe: () => ({ data: { member: { id: "me" } } }),
	useMeeting: () => ({ data: calls.meeting, isFetchedAfterMount: true }),
	meetingAccessLost: () => false,
	usePerson: () => ({ id: "me" }),
}));
vi.mock("../conversation-presentation.tsx", () => ({ primaryConversation: (items: unknown[]) => items[0] }));
vi.mock("../item-meeting-audio.tsx", () => ({ MeetingAudio: () => <span>player</span> }));
vi.mock("../meeting-detail.tsx", () => ({ useOpenMeetingDetail: () => calls.original }));
vi.mock("../task-detail.tsx", () => ({ useOpenTaskDetail: () => vi.fn() }));
vi.mock("../memory/memory-navigation.ts", () => ({ useSourceNavigation: () => ({ target: vi.fn() }) }));
vi.mock("../memory/memory-media.tsx", () => ({ MemoryThumb: () => <span>thumbnail</span> }));
vi.mock("../../app/draft-preset.ts", () => ({ requestPreset: calls.draft }));

function row(id: string, patch: Partial<PersonalRecord> = {}): PersonalRecord {
	return {
		id,
		kind: "memory",
		title: id,
		at: "2024-02-29",
		attachments: [],
		tags: [],
		saved: false,
		pinned: false,
		...patch,
	};
}
function mount(child: ReactNode, mode = "timeline") {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<MemoryRouter initialEntries={[`/memory?view=recall&mode=${mode}`]}>
				<div data-frame-scroll>{child}</div>
			</MemoryRouter>
		</I18nextProvider>,
	);
}
beforeEach(() => {
	calls.records = [];
	calls.pageCount = 1;
	calls.more = false;
	calls.meeting = null;
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

test("local calendar dates, Monday weeks and half-open date filters survive leap days", () => {
	expect(dayOf("2024-02-29")).toBe("2024-02-29");
	expect(periodStart("2024-03-03", "week")).toBe("2024-02-26");
	expect(periodStart("2024-03-04", "week")).toBe("2024-03-04");
	expect(dayBound("2024-02-29", true)).toBe(new Date(2024, 2, 1).toISOString());
});
test("folding preserves all explicit choices and restores the full original order", () => {
	const rows = Array.from({ length: 20 }, (_, i) => row(String(i), { saved: i === 6, pinned: i === 12 }));
	const steps = foldSteps(rows);
	expect(steps.flat()).toEqual(rows);
	expect(steps).toContain(rows[6]);
	expect(steps).toContain(rows[12]);
});
test("timeline zoom, focus, open and Ask use the original date and an unsent draft", () => {
	const open = vi.fn();
	calls.records = Array.from({ length: 10 }, (_, i) => row(`entry ${i}`, { kind: "message" }));
	mount(<RecallView onOpen={open} />);
	expect(screen.queryByText("entry 4")).toBeNull();
	fireEvent.click(screen.getByText("Show 5 in between"));
	fireEvent.click(screen.getByText("entry 4"));
	expect(open).toHaveBeenCalledWith(calls.records[4]);
	fireEvent.click(screen.getByText("Collapse records"));
	expect(screen.queryByText("entry 4")).toBeNull();
	fireEvent.click(screen.getByText("Year"));
	fireEvent.click(screen.getByText("2024"));
	expect(screen.getByText("February 2024")).toBeTruthy();
	fireEvent.click(screen.getByText("Day"));
	expect(calls.draft).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("Ask Yonder"));
	expect(calls.draft).toHaveBeenCalledWith("me", "main", expect.stringContaining("Feb 29, 2024"));
});
test("gallery asks the server for media before paging and keeps a metadata-only photo accessible", () => {
	const open = vi.fn();
	calls.records = [row("photo title", { kind: "photo" })];
	mount(<RecallView onOpen={open} />, "files");
	fireEvent.click(screen.getByText("Photos & videos"));
	expect(calls.query).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "media" }));
	fireEvent.click(screen.getByText("photo title"));
	expect(open).toHaveBeenCalledWith(calls.records[0]);
});
test("no location yields an explicit capture action. A place name alone never becomes a map pin", () => {
	const add = vi.fn();
	mount(<RecallView onOpen={vi.fn()} onAddPlace={add} />, "map");
	fireEvent.click(screen.getByText("Record a place"));
	expect(add).toHaveBeenCalledOnce();
	const list = places([
		row("0", { place: "harbour" }),
		row("1", { place: "harbour", location: { lat: 25, lng: 179.98 } }),
		row("2", { place: "island", location: { lat: 25, lng: -179.98 } }),
	]);
	const { pins, scale } = project(list, 520, 300, 1);
	expect(list.length).toBe(3);
	expect(pins.length).toBe(2);
	expect(scale).toBeGreaterThan(1000);
});
test("a recording without retained audio links exact events and avoids false midnight markers", () => {
	const open = vi.fn();
	const start = Date.parse("2024-02-29T00:00:00Z");
	calls.meeting = {
		id: "m",
		startedAt: start,
		durationMs: 60000,
		photos: [{ clientPhotoId: "camera", elapsedMs: 5000, byteLength: 2048 }],
		audioRetained: false,
		batches: [],
		segments: [],
	};
	calls.records = [
		row("day-only"),
		row("self", { meetingId: "m", at: new Date(start).toISOString() }),
		row("same time", { at: new Date(start + 1000).toISOString() }),
	];
	expect(markers(calls.meeting as MeetingRecord, calls.records, "photo").map((m) => m.ms)).toEqual([1000, 5000]);
	mount(<RecallRecording id="m" onOpen={open} />);
	expect(screen.queryByText("player")).toBeNull();
	fireEvent.click(screen.getByLabelText("Zoom in"));
	expect(screen.getByText("2×")).toBeTruthy();
	fireEvent.click(screen.getByText("same time"));
	expect(open).toHaveBeenCalledWith(calls.records[2]);
});

test("wide scales request a bounded history, and report a partial oldest bucket", () => {
	calls.records = [row("one"), row("two")];
	calls.more = true;
	mount(<RecallView onOpen={vi.fn()} />);
	expect(calls.next).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("Month"));
	expect(calls.next).toHaveBeenCalledOnce();
	expect(screen.getByText("2 loaded")).toBeTruthy();
	cleanup();
	calls.pageCount = 3;
	mount(<RecallView onOpen={vi.fn()} />);
	fireEvent.click(screen.getByText("Month"));
	expect(calls.next).toHaveBeenCalledOnce();
	fireEvent.click(screen.getByText("Load earlier records"));
	expect(calls.next).toHaveBeenCalledTimes(2);
});
test("file types and exact topic filters are applied before server pagination", () => {
	calls.records = [row("one", { tags: ["topic"] })];
	mount(<RecallView onOpen={vi.fn()} />, "files");
	fireEvent.click(screen.getByText("Links"));
	expect(calls.query).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "files", fileType: "links" }));
	fireEvent.click(screen.getByText("Audio"));
	expect(calls.query).toHaveBeenLastCalledWith(expect.objectContaining({ fileType: "audio" }));
	fireEvent.click(screen.getByText("Topics"));
	expect(calls.query).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "topics", tag: "topic" }));
});
test("saved moments remain visible, and derived documents keep their own target", () => {
	const open = vi.fn();
	calls.records = [
		row("source", { kind: "recording", meetingId: "m" }),
		row("derived", { kind: "file", sourceMeetingId: "m" }),
		row("saved", { kind: "file", saved: true }),
	];
	mount(<RecallView onOpen={open} />);
	expect(screen.queryByText("derived")).toBeNull();
	expect(screen.getByText("saved")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: /From this recording/ }));
	fireEvent.click(screen.getByText("derived"));
	expect(open).toHaveBeenCalledWith(calls.records[1]);
});

test("a reported task shows its update time, readable Markdown, and a source action", () => {
	const report = row("report", {
		kind: "item",
		itemId: "task",
		updatedAt: "2024-03-18T01:31:00Z",
		text: "**Next**\n- Visit\n- Read",
	});
	const view = mount(<RecallDetail record={report} onOpen={vi.fn()} />);
	expect(view.container.querySelector("time")?.dateTime).toBe(report.updatedAt);
	expect(screen.getByText("Next").tagName).toBe("STRONG");
	expect(screen.getAllByRole("listitem")).toHaveLength(2);
	expect(screen.getByRole("button", { name: /View task/ })).toBeTruthy();
});

test("an untitled photo post keeps its image count instead of a filename at every scale", () => {
	calls.records = [
		row("image.jpg", {
			kind: "note",
			attachments: ["a", "b", "c"].map((id) => ({
				id,
				name: "image.jpg",
				kind: "image",
				size: 12,
				mimeType: "image/jpeg",
			})),
		}),
	];
	mount(<RecallView onOpen={vi.fn()} />);
	for (const label of ["Day", "Month", "Year", "Week"]) {
		fireEvent.click(screen.getByText(label));
		expect(screen.queryByText("image.jpg")).toBeNull();
		expect(screen.getByText("3 photos")).toBeTruthy();
	}
});
