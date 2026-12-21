import { describe, expect, test } from "vitest";
import type { MeetingPhoto } from "../../lib/meeting-photos.ts";
import { liveRecordingRows, liveTranscriptEntries } from "./live-transcript.ts";

const photo = (id: string, elapsedMs: number): MeetingPhoto => ({
	id,
	elapsedMs,
	ownerId: "owner",
	recordingId: "recording",
	image: new Blob(),
});

test("late turns put a photo between known offsets without splitting speech or inventing a time for fallback", () => {
	const transcript = liveTranscriptEntries(
		[
			"00:00:01.200–00:00:03.600 第1段说话人1：A.",
			"00:00:04.300–00:00:06.200 第1段说话人1：B.",
			"00:00:06.300–00:00:07.100 第1段说话人1：C.",
			"00:00:07.300–00:00:08.100 第2段说话人1：D.",
			"00:00:08.200–00:00:08.400 归属待确认：E. 归属待确认",
			"00:00:08.500–00:00:08.600 归属待确认：F.",
			"第3段 · 说话人归属待确认",
			"12:30 is fine.",
		].join("\n"),
	);
	const shots = [photo("tail", 9900), photo("in-turn", 2500)];
	const speech = (items: ReturnType<typeof liveRecordingRows>) =>
		items.map((item) => (item.kind === "speech" ? item.text : item.item.id));
	expect(speech(liveRecordingRows(transcript.slice(0, 1), [], shots))).toEqual(["A.", "in-turn", "tail"]);
	const timeline = liveRecordingRows(transcript, [], shots);
	expect(speech(timeline)).toEqual(["A.", "in-turn", "B. C.", "D.", "E. 归属待确认", "F.", "12:30 is fine.", "tail"]);
	expect(timeline[2]).toMatchObject({
		timing: { startMs: 4300, endMs: 7100 },
		turns: [{ timing: { startMs: 4300, endMs: 6200 } }, { timing: { startMs: 6300, endMs: 7100 } }],
	});
	expect(timeline[6]).not.toHaveProperty("timing");
});

test("a photo due between two same-speaker sentences keeps them as separate entries", () => {
	const transcript = liveTranscriptEntries(
		["00:00:01.000–00:00:02.000 第1段说话人1：A.", "00:00:02.500–00:00:03.000 第1段说话人1：B."].join("\n"),
	);
	const items = liveRecordingRows(transcript, [], [photo("mid", 2500)]);
	expect(items.map((item) => (item.kind === "speech" ? item.text : item.item.id))).toEqual(["A.", "mid", "B."]);
});

test("single-source photos placed on the same millisecond come before speech", () => {
	const transcript = liveTranscriptEntries("00:00:05.000–00:00:06.000 第1段说话人1：A.");
	const rows = liveRecordingRows(transcript, [], [photo("tie", 5_000)]);
	expect(rows.map((row) => (row.kind === "speech" ? "speech" : `photo:${row.item.id}`))).toEqual([
		"photo:tie",
		"speech",
	]);
});

test("matching labels do not bridge long pauses or become huge combined paragraphs", () => {
	const long = "a".repeat(239);
	const turns = liveTranscriptEntries(
		[
			"00:00:00.000–00:00:01.000 第1段说话人1：A.",
			`00:00:07.000–00:00:08.000 第1段说话人1：${long}`,
			"00:00:08.020–00:00:09.000 第1段说话人1：B.",
		].join("\n"),
	);
	expect(liveRecordingRows(turns, [], [])).toEqual(turns);
});

describe("multi-source rows", () => {
	const shot = (id: string, atMs: number) => ({ kind: "photo" as const, id, atMs, photo: photo(id, atMs) });
	const clip = (id: string, atMs: number) => ({
		kind: "clip" as const,
		id,
		atMs,
		durationMs: 12_000,
		sourceId: "source-phone",
	});
	const line = (id: string, atMs: number, text: string) => ({
		kind: "message" as const,
		id,
		atMs,
		sender: "owner" as const,
		text,
		messageId: `m-${id}`,
	});

	test("photos, clips and chat interleave with speech by server time", () => {
		const transcript = liveTranscriptEntries(
			["00:00:01.000–00:00:03.000 第1段说话人1：第一段。", "00:00:09.000–00:00:11.000 第1段说话人1：第二段。"].join(
				"\n",
			),
		);
		const rows = liveRecordingRows(transcript, [
			// Deliberately out of order; the function sorts by server time.
			line("chat-b", 9_500, "这个数字记下"),
			shot("photo-1", 4_000),
			clip("clip-1", 6_000),
		]);
		expect(
			rows.map((row) =>
				row.kind === "speech"
					? `speech:${row.text}`
					: row.kind === "photo"
						? `photo:${row.item.id}`
						: row.kind === "clip"
							? `clip:${row.item.id}`
							: `message:${row.item.text}`,
			),
		).toEqual(["speech:第一段。", "photo:photo-1", "clip:clip-1", "speech:第二段。", "message:这个数字记下"]);
	});

	test("a photo with no blob is dropped but keeps the rest of the timeline stable", () => {
		const transcript = liveTranscriptEntries("00:00:01.000–00:00:02.000 第1段说话人1：A.");
		const rows = liveRecordingRows(transcript, [{ kind: "photo", id: "missing", atMs: 1_500 }, shot("shown", 2_500)]);
		expect(rows.map((row) => (row.kind === "speech" ? row.text : row.kind === "photo" ? row.item.id : "?"))).toEqual([
			"A.",
			"shown",
		]);
	});

	test("an item before the first sentence comes first; ties keep speech ahead of items", () => {
		const transcript = liveTranscriptEntries("00:00:05.000–00:00:06.000 第1段说话人1：A.");
		const rows = liveRecordingRows(transcript, [shot("early", 1_000), shot("tie", 5_000)]);
		expect(rows.map((row) => (row.kind === "speech" ? "speech" : `photo:${row.item.id}`))).toEqual([
			"photo:early",
			"speech",
			"photo:tie",
		]);
	});

	test("speech still merges across same-speaker speech when no item sits between them", () => {
		const transcript = liveTranscriptEntries(
			["00:00:01.000–00:00:02.000 第1段说话人1：A.", "00:00:02.100–00:00:03.000 第1段说话人1：B."].join("\n"),
		);
		const rows = liveRecordingRows(transcript, []);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ kind: "speech", text: "A. B." });
	});

	test("a multi-source item on the next sentence start millisecond does not split same-speaker speech", () => {
		const transcript = liveTranscriptEntries(
			["00:00:01.000–00:00:02.000 第1段说话人1：A.", "00:00:02.100–00:00:03.000 第1段说话人1：B."].join("\n"),
		);
		const rows = liveRecordingRows(transcript, [shot("tie", 2_100)]);
		expect(rows.map((row) => (row.kind === "speech" ? `speech:${row.text}` : `photo:${row.item.id}`))).toEqual([
			"speech:A. B.",
			"photo:tie",
		]);
	});
});
