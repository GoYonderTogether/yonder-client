// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { MeetingRecord, PersonalRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RecallDetail } from "./recall-detail.tsx";
import { dayBound, dayOf, foldSteps, periodStart, periods, timelineDays } from "./recall-model.ts";
import { mapLink, places, project } from "./recall-projection.ts";
import { markers, RecallRecording } from "./recall-recording.tsx";
import { RecallView } from "./recall-view.tsx";

const calls = vi.hoisted(() => ({
	records: [] as PersonalRecord[],
	query: vi.fn(),
	recordMap: vi.fn(),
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
	useApi: () => calls,
	useBot: () => ({ id: "agent" }),
	useConversations: () => ({ data: { items: [{ id: "main", isPrimary: true }] } }),
	useMe: () => ({ data: { member: { id: "me" } } }),
	useMeeting: () => ({ data: calls.meeting, isFetchedAfterMount: true }),
	meetingAccessLost: () => false,
	usePerson: () => ({ id: "me" }),
}));
vi.mock("../conversation-presentation.tsx", () => ({ primaryConversation: (items: unknown[]) => items[0] }));
vi.mock("../item-meeting-photos.tsx", () => ({ MeetingArchiveImage: () => null }));
vi.mock("../item-meeting-audio.tsx", () => ({ MeetingAudio: () => <span>player</span> }));
vi.mock("../meeting-detail.tsx", () => ({ useOpenMeetingDetail: () => calls.original }));
vi.mock("../task-detail.tsx", () => ({ useOpenTaskDetail: () => vi.fn() }));
vi.mock("../memory/memory-navigation.ts", () => ({ useSourceNavigation: () => ({ target: vi.fn() }) }));
vi.mock("../memory/memory-media.tsx", () => ({ MemoryThumb: () => <span>thumbnail</span> }));
vi.mock("../../preview/use-attachment-blob.ts", () => ({
	useAttachmentBlob: () => ({ load: vi.fn(), loadCached: vi.fn() }),
}));
vi.mock("../../preview/attachment-preview.tsx", () => ({
	AttachmentPreview: ({
		file,
		actions,
		imageNavigation,
	}: {
		file: { name: string };
		actions: ReactNode;
		imageNavigation: { move: (direction: 1) => void };
	}) => (
		<>
			<span>preview {file.name}</span>
			{actions}
			<button type="button" onClick={() => imageNavigation.move(1)}>
				Next image
			</button>
		</>
	),
}));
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
function mount(child: ReactNode, mode = "timeline", state?: { recallTag?: string }) {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<MemoryRouter initialEntries={[{ pathname: "/memory", search: `?view=recall&mode=${mode}`, state }]}>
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
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

function scaleControl() {
	return screen.getByRole("combobox", { name: "Time scale" });
}
function chooseScale(value: string) {
	fireEvent.change(scaleControl(), { target: { value: value.toLowerCase() } });
}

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
test("timeline keeps original chat records available without a second AI entry", () => {
	const open = vi.fn();
	calls.records = Array.from({ length: 10 }, (_, i) =>
		row(`entry ${i}`, {
			kind: "message",
			conversationId: "thread",
			at: new Date(2024, 1, 29, 8, 12 - i).toISOString(),
		}),
	);
	mount(<RecallView onOpen={open} />);
	expect(screen.queryByText("entry 4")).toBeNull();
	fireEvent.click(screen.getByText(/More sources/));
	fireEvent.click(screen.getByText("entry 4"));
	expect(open).toHaveBeenCalledWith(calls.records[4]);
	fireEvent.click(screen.getByText("Collapse sources"));
	expect(screen.queryByText("entry 4")).toBeNull();
	expect(screen.queryByRole("combobox", { name: "Time scale" })).toBeNull();
	expect(screen.queryByText("entry 4")).toBeNull();
	expect(calls.draft).not.toHaveBeenCalled();
	expect(screen.queryByText("Ask Yonder")).toBeNull();
});
test("gallery asks the server for media before paging and keeps a metadata-only photo accessible", () => {
	const open = vi.fn();
	calls.records = [row("photo title", { kind: "photo" })];
	mount(<RecallView onOpen={open} />, "files");
	fireEvent.click(screen.getByRole("button", { name: "Photos" }));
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
		title: "recorder",
		status: "completed",
		transcript: "",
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
	expect(screen.getByText("Original audio unavailable")).toBeTruthy();
	fireEvent.click(screen.getByText(/From this recording/));
	expect(screen.getByText("00:01")).toBeTruthy();
	fireEvent.click(screen.getByText("same time"));
	expect(open).toHaveBeenCalledWith(calls.records[2]);
});

test("wide scales request a bounded history, and report a partial oldest bucket", () => {
	calls.records = [row("one", { kind: "note" }), row("two", { kind: "note" })];
	calls.more = true;
	mount(<RecallView onOpen={vi.fn()} />);
	expect(calls.next).not.toHaveBeenCalled();
	chooseScale("Month");
	expect(calls.next).toHaveBeenCalledOnce();
	expect(screen.getByText("2 loaded")).toBeTruthy();
	cleanup();
	calls.pageCount = 3;
	mount(<RecallView onOpen={vi.fn()} />);
	chooseScale("Month");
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
	fireEvent.click(screen.getByRole("button", { name: "Files" }));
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
	fireEvent.click(screen.getByRole("button", { name: /Other sources/ }));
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
		chooseScale(label);
		expect(screen.queryByText("image.jpg")).toBeNull();
		expect(screen.getByText(/3 photos/)).toBeTruthy();
	}
});

function chat(id: string, at: string, patch: Partial<PersonalRecord> = {}) {
	return row(id, { kind: "message", conversationId: "one", at, ...patch });
}
test("unmarked chats are not timeline events, even across days and threads", () => {
	const instant = (day: number, hour: number, minute: number) => new Date(2024, 1, day, hour, minute).toISOString();
	const rows = [
		chat("a", instant(28, 3, 35)),
		chat("b", instant(28, 3, 5)),
		chat("c", instant(28, 2, 34)),
		chat("d", instant(28, 2, 20), { conversationId: "two" }),
		chat("e", instant(28, 2, 10), { saved: true }),
		chat("f", instant(28, 0, 1)),
		chat("g", instant(27, 23, 59)),
	];
	const { days, otherDays } = timelineDays(rows);
	expect(days).toHaveLength(1);
	expect(days[0]?.moments.map((m) => m.record.id)).toEqual(["e"]);
	expect(days[0]?.archive.map((r) => r.id)).toEqual(["a", "b", "c", "d", "f"]);
	expect(otherDays[0]?.archive.map((r) => r.id)).toEqual(["g"]);
	expect(timelineDays(rows, true).days.map((d) => d.moments.length)).toEqual([6, 1]);
});
test("adjacent pages join once and a collapsed chat attachment remains available with its original target", () => {
	const open = vi.fn();
	const recent = chat("message a", "2024-03-04T03:25:00Z");
	const original = chat("paper", "2024-03-04T03:23:00Z", {
		kind: "attachment",
		messageId: "sent",
		attachments: [{ id: "doc", name: "paper.pdf", mimeType: "application/pdf", size: 500, kind: "file" }],
	});
	const older = chat("message b", "2024-03-04T03:19:00Z");
	calls.records = [recent, original, original, older];
	const [group] = periods(calls.records, "day");
	expect(group?.records).toEqual([recent, original, older]);
	mount(<RecallView onOpen={open} />);
	expect(screen.queryByText("message a")).toBeNull();
	expect(screen.queryByText("paper")).toBeNull();
	fireEvent.click(screen.getByText(/More sources/));
	fireEvent.click(screen.getByText("paper"));
	expect(open).toHaveBeenCalledWith(original);

	expect(screen.getAllByText("paper")).toHaveLength(1);
	fireEvent.click(screen.getByText("message b"));
	expect(open).toHaveBeenLastCalledWith(older);
});
test("all five destinations are visible, and topics stays focused on tagged records", () => {
	calls.records = [row("my note", { kind: "note", tags: ["Trips"] })];
	mount(<RecallView onOpen={vi.fn()} />);
	const nav = screen.getByRole("navigation");
	expect(Array.from(nav.querySelectorAll("button"), (b) => b.textContent)).toEqual([
		"Timeline",
		"Photos",
		"Map",
		"Topics",
		"Files",
	]);
	expect(screen.queryByRole("searchbox")).toBeNull();
	expect(screen.getByRole("button", { name: "Timeline" })).toHaveAttribute("aria-current", "page");
	fireEvent.click(screen.getByText("Topics"));
	expect(screen.queryByText("Pin a recurring task")).toBeNull();
	expect(screen.getByText("Trips")).toBeVisible();
	expect(screen.getByText("Topics")).toHaveAttribute("aria-current", "page");
	fireEvent.click(screen.getByText("Timeline"));
	expect(screen.getByText("my note")).toBeTruthy();
});
test("a linked tag remains active until explicitly cleared", () => {
	calls.records = [row("Note", { kind: "note", tags: ["Trips"] })];
	mount(<RecallView onOpen={vi.fn()} />, "topics", { recallTag: "Trips" });
	expect(screen.getByText("#Trips")).toBeTruthy();
	fireEvent.click(screen.getByText("Timeline"));
	expect(calls.query).toHaveBeenLastCalledWith(expect.objectContaining({ tag: "Trips" }));
	fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
	expect(screen.queryByText("#Trips")).toBeNull();
	expect(calls.query).toHaveBeenLastCalledWith({ view: "all", limit: 500 });
});
test("nearby pictures cluster on device, selection shows only that place and never loads a map service", () => {
	const photo = (id: string, lng: number) =>
		row(id, {
			kind: "photo",
			location: { lat: 20, lng },
			attachments: [{ id, kind: "image", name: id, mimeType: "image/jpeg", size: 1000 }],
		});
	const a = photo("One", 10),
		b = photo("Two", 10.0001),
		c = photo("Far", 11);
	calls.records = [a, b, c];
	expect(places(calls.records).length).toBe(2);
	const open = vi.fn();
	const view = mount(<RecallView onOpen={open} />, "map");
	expect(view.container.querySelector("iframe,img[src*='maps.apple.com']")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "2 photos" }));
	expect(screen.queryByRole("button", { name: "Far" })).toBeNull();
	expect(screen.getByRole("link", { name: /latest photo location/ }).getAttribute("href")).toBe(mapLink(a));
	fireEvent.click(screen.getByRole("button", { name: "One" }));
	expect(screen.getByText("preview One")).toBeTruthy();
	fireEvent.click(screen.getByText("Next image"));
	expect(screen.getByText("preview Two")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Record" }));
	expect(open).toHaveBeenCalledWith(b);
	expect(mapLink(b)).toBe("https://maps.apple.com/?ll=20,10.0001&q=20,10.0001");
	expect(mapLink(row("No fix", { place: "A & B" }))).toBe("https://maps.apple.com/?q=A%20%26%20B");
	expect(mapLink(row("Bad", { location: { lat: 120, lng: 0 } }))).toBeUndefined();
});

test("Revisit only requests a single viewport on confirmation. Unavailable Amap retains local selection", async () => {
	vi.stubEnv("VITE_YONDER_LOCAL_ATLAS", "0");
	calls.records = [
		row("secret", { place: "Garden", location: { lat: 30, lng: 120 } }),
		row("elsewhere", { place: "Lake", location: { lat: 30.2, lng: 120.1 } }),
	];
	calls.recordMap.mockRejectedValueOnce(new Error("503"));
	mount(<RecallView onOpen={vi.fn()} />, "map");
	fireEvent.click(screen.getByRole("button", { name: /Garden.*entries/, pressed: false }));
	fireEvent.click(screen.getByRole("button", { name: "Amap" }));
	expect(calls.recordMap).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Allow this time" }));
	await screen.findByRole("button", { name: /Map unavailable/ });
	expect(calls.recordMap).toHaveBeenCalledOnce();
	expect(calls.recordMap).toHaveBeenCalledWith(
		{
			center: { lat: expect.closeTo(30.1), lng: expect.closeTo(120.05) },
			width: 380,
			height: 300,
			zoom: expect.any(Number),
		},
		expect.any(AbortSignal),
	);
	fireEvent.click(screen.getByRole("button", { name: "Turn off Amap" }));
	expect(screen.getByRole("button", { name: /Garden.*entries/, pressed: true })).toBeTruthy();
});

test("an optional atlas stays same-origin, scales with the pins and never obscures photo fixes", async () => {
	const transport = vi.fn().mockResolvedValue({
		ok: true,
		json: async () => ({
			west: 9.99,
			east: 10.01,
			north: 20.01,
			south: 19.99,
			layers: { water: "M0 0L20 20Z", minor: "M0 0L10 10", main: "M0 0L12 20" },
			labels: [
				{ lng: 10, lat: 20, name: "Behind a pin", rank: 0 },
				{ lng: 10.0025, lat: 20, name: "Lower rank", rank: 2 },
				{ lng: 10.0025, lat: 20, name: "City", rank: 0 },
			],
		}),
	});
	vi.stubGlobal("Path2D", class {});
	vi.stubGlobal("fetch", transport);
	vi.stubEnv("VITE_YONDER_LOCAL_ATLAS", "0");
	calls.records = [row("Secret", { location: { lng: 10, lat: 20 } })];
	const off = mount(<RecallView onOpen={vi.fn()} />, "map");
	expect(transport).not.toHaveBeenCalled();
	off.unmount();
	const ctx = {
		canvas: document.createElement("canvas"),
		save: vi.fn(),
		restore: vi.fn(),
		translate: vi.fn(),
		scale: vi.fn(),
		setTransform: vi.fn(),
		fill: vi.fn(),
		fillRect: vi.fn(),
		stroke: vi.fn(),
		fillText: vi.fn(),
		strokeText: vi.fn(),
		measureText: () => ({ width: 35 }),
	};
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
	vi.stubEnv("VITE_YONDER_LOCAL_ATLAS", "1");
	mount(<RecallView onOpen={vi.fn()} />, "map");
	const link = await screen.findByRole("link", { name: /OpenStreetMap/ });
	expect(link.getAttribute("href")).toBe("https://www.openstreetmap.org/copyright");
	expect(transport).toHaveBeenCalledWith(
		"/atlas.json",
		expect.objectContaining({ mode: "same-origin", redirect: "error", referrerPolicy: "no-referrer" }),
	);
	expect(ctx.fillText.mock.calls.map(([label]) => label)).toEqual(["City"]);
	const [x, y] = ctx.translate.mock.calls[0] ?? [];
	const [sx, sy] = ctx.scale.mock.calls[0] ?? [];
	expect(x + 5000 * sx).toBeCloseTo(190);
	expect(y + 5000 * sy).toBeCloseTo(150);
	expect(ctx.stroke).toHaveBeenCalledTimes(1);
	ctx.stroke.mockClear();
	fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
	expect(ctx.stroke).toHaveBeenCalledTimes(2);
	expect(transport).toHaveBeenCalledTimes(1);
});
test("a missing local atlas leaves the point selection accessible and does not fetch external tiles", async () => {
	const transport = vi.fn().mockResolvedValue({ ok: false });
	vi.stubEnv("VITE_YONDER_LOCAL_ATLAS", "1");
	vi.stubGlobal("Path2D", class {});
	vi.stubGlobal("fetch", transport);
	calls.records = [row("here", { place: "Hill", location: { lng: 10, lat: 20 } })];
	await act(async () => {
		mount(<RecallView onOpen={vi.fn()} />, "map");
	});
	expect(screen.queryByRole("link", { name: /OpenStreetMap/ })).toBeNull();
	expect(screen.getByRole("button", { name: /Hill.*entries/, pressed: false })).toBeTruthy();
	expect(transport).toHaveBeenCalledTimes(1);
});

test("old and current photo links open the library directly, with no duplicate files filter", () => {
	calls.records = [row("image", { kind: "photo" })];
	for (const mode of ["files&type=media", "media"]) {
		mount(<RecallView onOpen={vi.fn()} />, mode);
		expect(screen.getByText("Photos")).toHaveAttribute("aria-current", "page");
		expect(calls.query).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "media" }));
		fireEvent.click(screen.getByRole("button", { name: "Files" }));
		expect(screen.getByRole("button", { name: "Files" })).toHaveAttribute("aria-current", "page");
		expect(screen.queryByText("Photos & videos")).toBeNull();
		expect(screen.getAllByRole("button", { name: "Photos" })).toHaveLength(1);
		expect(calls.query).toHaveBeenLastCalledWith({ view: "all", mode: "files", limit: 500 });
		cleanup();
	}
});

test("the photo library swipes between pictures in a post and across months while retaining other media", () => {
	const open = vi.fn();
	const picture = (id: string) => ({ id, kind: "image" as const, mimeType: "image/jpeg", name: id, size: 1 });
	calls.records = [
		row("Post", {
			kind: "note",
			attachments: [
				picture("first.jpg"),
				picture("second.jpg"),
				{ id: "a", name: "clip.mov", kind: "file", mimeType: "video/quicktime", size: 1 },
			],
		}),
		row("Older", { kind: "photo", at: "2024-01-16", attachments: [picture("third.jpg")] }),
	];
	mount(<RecallView onOpen={open} />, "files");
	fireEvent.click(screen.getByRole("button", { name: "Photos" }));
	fireEvent.click(screen.getByRole("button", { name: "first.jpg" }));
	expect(screen.getByText("preview first.jpg")).toBeTruthy();
	fireEvent.click(screen.getByText("Next image"));
	expect(screen.getByText("preview second.jpg")).toBeTruthy();
	fireEvent.click(screen.getByText("Next image"));
	expect(screen.getByText("preview third.jpg")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Record" }));
	expect(open).toHaveBeenCalledWith(calls.records[1]);
	fireEvent.click(screen.getByText("clip.mov"));
	expect(open).toHaveBeenLastCalledWith(calls.records[0]);
});

test("the overview shares one date heading with the selector and drills down to the original day", () => {
	calls.records = [row("A walk", { kind: "note" })];
	const view = mount(<RecallView onOpen={vi.fn()} />);
	chooseScale("Year");
	for (const next of ["month", "week", "day"]) {
		const heading = view.container.querySelector(".recall-date-heading");
		expect(heading?.contains(scaleControl())).toBe(true);
		expect(heading?.textContent).toContain("2024");
		const title = heading?.querySelector("button");
		if (!title) throw new Error("Missing period title");
		fireEvent.click(title);
		expect(scaleControl()).toHaveProperty("value", next);
	}
	expect(screen.getByText("A walk")).toBeTruthy();
});

test("a two-finger gesture on a short timeline can leave the year view without zooming the page", () => {
	calls.records = [row("one", { kind: "note" })];
	mount(<RecallView onOpen={vi.fn()} />);
	const target = scaleControl().closest(".recall-timeline");
	if (!target) throw new Error("Missing timeline");
	const points = (radius: number) => [
		{ pageX: 180 + radius, pageY: 320 },
		{ pageX: 180 - radius, pageY: 320 },
	];
	chooseScale("Year");
	expect(fireEvent.touchStart(target, { touches: points(30) })).toBe(false);
	expect(fireEvent.touchMove(target, { touches: points(95) })).toBe(false);
	fireEvent.touchEnd(target, { touches: [] });
	expect(scaleControl()).toHaveProperty("value", "month");
});

test("days and intervals descend after genuine overlap has been identified", () => {
	const at = (day: number, h: number, m = 0) => new Date(2025, 0, day, h, m).toISOString();
	const newer = row("Earlier note", { kind: "note", at: at(16, 7) });
	const older = row("Train", { kind: "event", connector: "apple-calendar", at: at(15, 7), endsAt: at(15, 19) });
	const morning = row("Talk", { kind: "recording", at: at(15, 8, 15), endsAt: at(15, 9, 40) });
	const around = row("Notes", { kind: "note", at: at(15, 8, 55) });
	const after = row("Walk", { kind: "place", at: at(15, 10) });
	const dateOnly = row("No hour", { kind: "event", connector: "custom:private-key", at: "2025-01-16" });
	calls.records = [after, around, newer, older, dateOnly, morning];
	const view = mount(<RecallView onOpen={vi.fn()} />);
	expect(Array.from(view.container.querySelectorAll(".recall-moment-title"), (el) => el.textContent)).toEqual([
		"Earlier note",
		"No hour",
		"Walk",
		"Notes",
		"Talk",
		"Train",
	]);
	expect(screen.getByText("08:15–09:40")).toBeTruthy();
	expect(view.container.querySelectorAll("[data-during=true]")).toHaveLength(1);
	expect(screen.getByText("Notes").closest("[data-during]")).toBeTruthy();
	expect(screen.queryByText("00:00")).toBeNull();
	expect(screen.queryByText(/private-key/)).toBeNull();
	expect(screen.getByText("Apple Calendar · Scheduled")).toBeTruthy();
});

test("a loaded day has one disclosure for all other sources, including duplicate evidence", () => {
	const at = "2025-01-16";
	const each = (id: string, patch: Partial<PersonalRecord>) => row(id, { at, ...patch });
	const main = each("Original", { kind: "recording", meetingId: "recording" });
	const docs = [
		each("First", { kind: "file", sourceMeetingId: "recording" }),
		each("Second", { kind: "memory", sourceMeetingId: "recording" }),
		each("Task", { kind: "item" }),
		each("Unmarked chat", { kind: "message" }),
	];
	calls.records = [main, ...docs, each("Selected", { kind: "message", saved: true })];
	const view = mount(<RecallView onOpen={vi.fn()} />);
	expect(view.container.querySelectorAll(".recall-fold")).toHaveLength(1);
	expect(screen.getByText("Selected")).toBeTruthy();
	fireEvent.click(screen.getByText("Other sources · 4"));
	for (const r of docs) expect(screen.getByText(r.title)).toBeTruthy();
	fireEvent.click(screen.getByText("Collapse sources"));
	for (const scale of ["Week", "Month", "Year", "Day"]) {
		chooseScale(scale);
		for (const r of docs) expect(screen.queryByText(r.title)).toBeNull();
	}
});

test("bursts preserve individual originals and stop at another place, a time gap or a selected photo", () => {
	const photo = (id: string, m: number, lng = 10, saved = false) =>
		row(id, {
			kind: "photo",
			saved,
			at: new Date(2025, 0, 2, 9, m).toISOString(),
			location: { lat: 34, lng },
			attachments: [{ id, kind: "image", name: id, mimeType: "image/jpeg", size: 10 }],
		});
	calls.records = [
		photo("marked", 13, 11, true),
		photo("late", 12, 11),
		photo("moved", 4, 11),
		photo("second", 3),
		photo("first", 1),
	];
	expect(timelineDays(calls.records).days[0]?.moments.map((m) => m.records.length)).toEqual([1, 1, 1, 2]);
	const open = vi.fn();
	mount(<RecallView onOpen={open} />);
	fireEvent.click(
		screen
			.getByText("09:01–09:03")
			.closest("article")
			?.querySelector(".recall-moment-photos button") as HTMLButtonElement,
	);
	expect(screen.getByText("preview first")).toBeTruthy();
	fireEvent.click(screen.getByText("Next image"));
	expect(screen.getByText("preview second")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Record" }));
	expect(open).toHaveBeenCalledWith(calls.records[3]);
});

test("two moments in one connector thread remain distinct while repeated evidence is accessible once per id", () => {
	const entry = (id: string, minute: number, title: string) =>
		row(id, {
			kind: "memory",
			at: new Date(2025, 0, 2, 9, minute).toISOString(),
			title,
			entryId: id,
			connector: "wechat-history",
			threadRef: "opaque",
		});
	const rows = [entry("third", 42, "Two"), entry("copy", 1, "One"), entry("first", 1, "One")];
	const day = timelineDays(rows).days[0];
	expect(day?.moments.map((m) => m.record.title)).toEqual(["Two", "One"]);
	expect(day?.archive).toHaveLength(1);
	expect(timelineDays(rows, true).days[0]?.moments).toHaveLength(3);
});

test("a full page of unselected chat still looks for experiences but stops after the bounded prefetch", () => {
	calls.records = [chat("unselected", "2025-01-08T14:05:00Z"), chat("earlier", "2025-01-03T16:03:00Z")];
	calls.more = true;
	mount(<RecallView onOpen={vi.fn()} />);
	expect(calls.next).toHaveBeenCalledOnce();
	expect(screen.getByText("More sources · 2")).toBeTruthy();
	cleanup();
	calls.pageCount = 3;
	mount(<RecallView onOpen={vi.fn()} />);
	expect(calls.next).toHaveBeenCalledOnce();
	fireEvent.click(screen.getByText("More sources · 2"));
	expect(screen.getByText("unselected")).toBeTruthy();
	expect(screen.getByText("earlier")).toBeTruthy();
});

test("verified conversation evidence leads its linked recording with both originals directly available", () => {
	const recording = row("Sound", {
		kind: "recording",
		meetingId: "a",
		at: new Date(2025, 0, 2, 9, 3).toISOString(),
		endsAt: new Date(2025, 0, 2, 9, 38).toISOString(),
	});
	const experience = row("Agreement", {
		kind: "memory",
		connector: "wechat-history",
		sourceMeetingId: "a",
		at: new Date(2025, 0, 2, 9, 5).toISOString(),
		endsAt: new Date(2025, 0, 2, 9, 25).toISOString(),
	});
	calls.records = [recording, experience];
	const open = vi.fn();
	const view = mount(<RecallView onOpen={open} />);
	expect(view.container.querySelectorAll(".recall-moment")).toHaveLength(1);
	expect(screen.getByText("09:05–09:25")).toBeTruthy();
	expect(screen.getByText("WeChat")).toBeTruthy();
	fireEvent.click(screen.getByText("Agreement"));
	expect(open).toHaveBeenCalledWith(experience);
	fireEvent.click(screen.getByText("09:03–09:38"));
	expect(open).toHaveBeenLastCalledWith(recording);
	expect(timelineDays(calls.records, true).days[0]?.moments).toHaveLength(2);
});

test("a linked recording with identical endpoints shows only its actual playback duration below the moment", () => {
	const range = { at: new Date(2025, 0, 1, 9, 30).toISOString(), endsAt: new Date(2025, 0, 1, 9, 54).toISOString() };
	const audio = row("Recording", { ...range, kind: "recording", meetingId: "a", durationMs: 1200000 });
	const experience = row("Call", { ...range, kind: "memory", sourceMeetingId: "a", connector: "wechat-history" });
	calls.records = [experience, audio];
	const open = vi.fn();
	mount(<RecallView onOpen={open} />);
	expect(screen.getAllByText("09:30–09:54")).toHaveLength(1);
	fireEvent.click(screen.getByRole("button", { name: /Listen to recording.*20:00/ }));
	expect(open).toHaveBeenCalledWith(audio);
});

test("only pinned rows use a pin, including when the record is also bookmarked", () => {
	calls.records = [
		row("kept", { saved: true }),
		row("important", { pinned: true, saved: true }),
		row("plain", { kind: "note" }),
	];
	mount(<RecallView onOpen={vi.fn()} />);
	expect(screen.getByLabelText("Saved")).toHaveClass("lucide-bookmark");
	expect(screen.getByLabelText("Pinned")).toHaveClass("lucide-pin");
});

test("only dated Apple notes and voice memos surface as originals, with no invented hour or import timestamp", () => {
	const note = row("Note A", { kind: "file", connector: "apple-notes", path: "/sources/apple-notes/a.md" });
	const memo = row("Memo A", { kind: "file", connector: "apple-voice-memos", path: "/sources/apple-voice-memos/b.md" });
	const imported = row("Imported", { kind: "file", connector: "apple-notes", at: "2024-02-29T03:00:00Z" });
	const generic = row("Other", { kind: "file", path: "/sources/apple-notes/c.md" });
	const index = row("Index", { kind: "file", connector: "apple-notes", path: "/sources/apple-notes/index.md" });
	const invalid = row("Invalid", { kind: "file", connector: "apple-notes", at: "2023-02-29" });
	calls.records = [note, memo, imported, generic, index, invalid];
	const { days } = timelineDays(calls.records);
	expect(days).toHaveLength(1);
	expect(days[0]?.moments.map((m) => m.record)).toEqual([note, memo]);
	const view = mount(<RecallView onOpen={vi.fn()} />);
	expect(view.container.querySelectorAll(".recall-stamp time")).toHaveLength(0);
	expect(screen.getByText("Note A")).toBeTruthy();
	expect(screen.getByText("Memo A")).toBeTruthy();
	expect(screen.queryByText("Imported")).toBeNull();
});

test("a focused timeline shows matches in reverse order even if fully folded on the ordinary axis", () => {
	const older = chat("A", new Date(2024, 1, 29, 8).toISOString());
	const newer = chat("B", new Date(2024, 1, 29, 21).toISOString());
	const records = [older, newer];
	expect(timelineDays(records).days).toHaveLength(0);
	expect(timelineDays(records, true).days[0]?.moments.map((m) => m.record)).toEqual([newer, older]);
});

test("an unselected all-day calendar entry stays in sources and is searchable without affecting other dates", () => {
	const event = (id: string, patch: Partial<PersonalRecord> = {}) =>
		row(id, { kind: "event", connector: "apple-calendar", ...patch });
	const floating = event("Date only");
	const midnight = event("Timed", { at: new Date(2024, 1, 29, 0).toISOString() });
	const kept = event("Kept", { saved: true });
	const pinned = event("Important", { pinned: true });
	const another = event("Another calendar day", { at: "2024-01-14" });
	calls.records = [floating, midnight, kept, pinned, another];
	const { days, otherDays } = timelineDays(calls.records);
	expect(days[0]?.archive).toEqual([floating]);
	expect(days[0]?.moments.map((m) => m.record)).toEqual([midnight, kept, pinned]);
	expect(otherDays[0]?.archive).toEqual([another]);
	mount(<RecallView onOpen={vi.fn()} />);
	expect(screen.queryByText("Date only")).toBeNull();
	chooseScale("Month");
	expect(screen.queryByText("January 2024")).toBeNull();
	chooseScale("Day");
	expect(timelineDays(calls.records, true).days.flatMap((d) => d.moments.map((m) => m.record))).toContain(floating);
});

test("the scale control remains with the active date after scrolling past the newest day", () => {
	calls.records = [
		row("latest", { kind: "note", at: "2025-06-28" }),
		row("earlier", { kind: "note", at: "2025-04-13" }),
	];
	const view = mount(<RecallView onOpen={vi.fn()} />);
	const tools = view.container.querySelector<HTMLElement>(".recall-time-tools");
	const frame = view.container.querySelector<HTMLElement>("[data-frame-scroll]");
	const previous = view.container.querySelector<HTMLElement>('[data-period="2025-04-13"]');
	if (!tools || !frame || !previous) throw new Error("Missing date controls");
	expect(tools.textContent).toContain("June 28");
	Object.defineProperty(tools, "offsetHeight", { value: 98 });
	tools.getBoundingClientRect = () => new DOMRect(0, 0, 335, 98);
	previous.getBoundingClientRect = () => new DOMRect(0, 97, 335, 650);
	fireEvent.scroll(frame);
	expect(tools.textContent).toContain("April 13");
	for (const scale of ["Week", "Month", "Year", "Day"]) {
		expect(tools.contains(scaleControl())).toBe(true);
		chooseScale(scale);
		expect(scaleControl()).toHaveProperty("value", scale.toLowerCase());
	}
});

test("files split mixed records, open each attachment independently and keep the source accessible", () => {
	const open = vi.fn();
	const post = row("Post", {
		kind: "note",
		attachments: [
			{ id: "one", name: "one.jpg", kind: "image", mimeType: "image/jpeg", size: 2048 },
			{ id: "two", name: "two.pdf", kind: "file", mimeType: "application/pdf", size: 3145728 },
			{ id: "three", name: "three.mov", kind: "file", mimeType: "video/quicktime", size: 1 },
		],
	});
	calls.records = [post, row("Meeting", { kind: "recording", meetingId: "m", at: "2023-01-01", durationMs: 45000 })];
	const view = mount(<RecallView onOpen={open} />, "files");
	const files = () => Array.from(view.container.querySelectorAll(".files-info > span"), (node) => node.textContent);
	expect(files()).toEqual(["one.jpg", "two.pdf", "three.mov", "Meeting"]);
	expect(screen.getByText("3 MB")).toBeTruthy();
	expect(screen.getByText("00:45")).toBeTruthy();
	fireEvent.click(screen.getByText("Time"));
	expect(files()).toEqual(["Meeting", "one.jpg", "two.pdf", "three.mov"]);
	fireEvent.click(screen.getByText("Videos"));
	expect(calls.query).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "media" }));
	expect(files()).toEqual(["three.mov"]);
	fireEvent.click(screen.getByText("Images"));
	expect(files()).toEqual(["one.jpg"]);
	fireEvent.click(screen.getByText("Documents"));
	expect(files()).toEqual(["two.pdf"]);
	fireEvent.click(screen.getByText("View original record"));
	expect(open).toHaveBeenCalledWith(post);
	fireEvent.click(screen.getByText("two.pdf"));
	expect(screen.getByText("preview two.pdf")).toBeTruthy();
});
