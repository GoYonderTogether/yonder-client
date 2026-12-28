import { QueryClient } from "@tanstack/react-query";
import type { MeetingLiveCurrent } from "@yonder/protocol";
import { describe, expect, test } from "vitest";
import { keys } from "../query/keys.ts";
import {
	applyLiveCaption,
	applyLiveItem,
	applyLiveItemAdded,
	applyLiveSources,
	applyLiveState,
} from "./live-scene-cache.ts";

function scene(overrides: Partial<MeetingLiveCurrent> = {}): MeetingLiveCurrent {
	return {
		meetingId: "mtg",
		conversationId: "c",
		title: "Talk",
		startedAtMs: 0,
		captureState: "recording",
		pausedBy: null,
		endedBy: null,
		sources: [],
		photos: [],
		clips: [],
		transcript: "00:00:01.000–00:00:02.000 第1段说话人1：第一句。",
		...overrides,
	};
}

describe("meeting.live.* cache writers", () => {
	test("state events pause or remove only the live scene they name", () => {
		const client = new QueryClient();
		client.setQueryData(keys.meetings.liveScene(), scene());
		applyLiveState(client, { meetingId: "mtg", captureState: "paused", pausedBy: "src-mac", endedBy: null });
		expect(client.getQueryData<MeetingLiveCurrent>(keys.meetings.liveScene())).toMatchObject({
			captureState: "paused",
			pausedBy: "src-mac",
		});
		applyLiveState(client, { meetingId: "other", captureState: "ended", pausedBy: null, endedBy: "src-x" });
		expect(client.getQueryData<MeetingLiveCurrent>(keys.meetings.liveScene())?.captureState).toBe("paused");
		applyLiveState(client, { meetingId: "mtg", captureState: "ended", pausedBy: null, endedBy: "src-x" });
		expect(client.getQueryData(keys.meetings.liveScene())).toBeNull();
		client.clear();
	});

	test("a source event replaces the whole list, so a join or a leave is reflected in one write", () => {
		const client = new QueryClient();
		client.setQueryData(keys.meetings.liveScene(), scene());
		const sources = [
			{
				id: "src-1",
				deviceId: "d1",
				deviceName: "Mac",
				role: "primary_audio" as const,
				joinedAt: 0,
				leftAt: null,
				clockOffsetMs: 0,
			},
		];
		applyLiveSources(client, { meetingId: "mtg", sources });
		expect(client.getQueryData<MeetingLiveCurrent>(keys.meetings.liveScene())?.sources).toEqual(sources);
		client.clear();
	});

	test("a photo and a clip land on the timeline in server order; a transcript segment joins the stored text", () => {
		const client = new QueryClient();
		client.setQueryData(keys.meetings.liveScene(), scene());
		applyLiveItemAdded(client, {
			meetingId: "mtg",
			item: { kind: "photo", id: "p2", sourceId: "s", serverAtMs: 9_000, byteLength: 10 },
		});
		applyLiveItemAdded(client, {
			meetingId: "mtg",
			item: { kind: "photo", id: "p1", sourceId: "s", serverAtMs: 5_000, byteLength: 10 },
		});
		applyLiveItemAdded(client, {
			meetingId: "mtg",
			item: {
				kind: "clip",
				clip: { id: "c1", sourceId: "s", serverAtMs: 7_000, durationMs: 4_000, objectKey: "k", byteLength: 1 },
			},
		});
		applyLiveItemAdded(client, {
			meetingId: "mtg",
			item: { kind: "transcript", sourceId: "s", startMs: 3_000, endMs: 4_000, text: "第二句。" },
		});
		const live = client.getQueryData<MeetingLiveCurrent>(keys.meetings.liveScene());
		expect(live?.photos.map((photo) => photo.id)).toEqual(["p1", "p2"]);
		expect(live?.clips.map((clip) => clip.id)).toEqual(["c1"]);
		// Appended in the stored sentence form the reader parses, not a raw line.
		expect(live?.transcript.split("\n").at(-1)).toBe("00:00:03.000–00:00:04.000 归属待确认：第二句。");
		client.clear();
	});

	const sentence = { kind: "transcript" as const, sourceId: "mic", startMs: 1000, endMs: 2000, text: "第一句。" };

	test("a speaker-labelled snapshot arriving first wins over the later wire rendering", () => {
		const client = new QueryClient();
		const key = keys.meetings.liveScene();
		const snapshot = scene({ recentCaptionIds: ["first"] });
		client.setQueryData(key, snapshot);
		applyLiveItemAdded(client, {
			meetingId: "mtg",
			item: { ...sentence, captionId: "first", text: "说话人 1：第一句。" },
		});
		expect(client.getQueryData(key)).toEqual(snapshot);
		client.clear();
	});

	test("replayed IDs are ignored, but different tracks can have identical text and timing", () => {
		const first = applyLiveItem(scene({ transcript: "" }), { ...sentence, captionId: "first" });
		const both = applyLiveItem(first, { ...sentence, sourceId: "remote", captionId: "second" });
		expect(both.recentCaptionIds).toEqual(["first", "second"]);
		expect(both.transcript.split("\n")).toEqual([first.transcript, first.transcript]);
		expect(applyLiveItem(both, { ...sentence, captionId: "first", text: "第一句", endMs: 2100 })).toBe(both);
	});

	test("the last 64 IDs cover the oldest retained caption without trimming any transcript rows", () => {
		let live = scene({ transcript: "" });
		const ids = Array.from({ length: 65 }, (_, index) => String(index));
		for (const captionId of ids) live = applyLiveItem(live, { ...sentence, captionId });
		expect(live.recentCaptionIds).toEqual(ids.slice(1));
		expect(live.transcript.split("\n")).toHaveLength(65);
		expect(applyLiveItem(live, { ...sentence, captionId: "1" })).toBe(live);
	});

	test("legacy captions without IDs still filter only exact duplicate lines", () => {
		const first = applyLiveItem(scene({ transcript: "" }), sentence);
		expect(first.recentCaptionIds).toBeUndefined();
		expect(applyLiveItem(first, sentence)).toEqual(first);
		const repeat = applyLiveItem(first, { ...sentence, startMs: 2000, endMs: 3000 });
		expect(repeat.transcript.split("\n")).toHaveLength(2);
	});

	test("overlapping sentences on one track revise in place and finish independently", () => {
		const client = new QueryClient();
		const key = keys.meetings.liveScene();
		const captions = () => client.getQueryData<MeetingLiveCurrent>(key)?.captions;
		client.setQueryData(key, scene());
		const first = {
			meetingId: "mtg",
			sourceId: "mic",
			streamId: "live",
			sentenceId: 0,
			startMs: 2000,
			endMs: 4000,
			text: "周五下午",
			final: false,
		};
		const second = { ...first, sentenceId: 1, startMs: 3450, endMs: 5300 };
		applyLiveCaption(client, first);
		applyLiveCaption(client, second);
		expect(captions()).toEqual([first, second]);
		const revised = { ...first, text: "周五下午三点。" };
		applyLiveCaption(client, revised);
		expect(captions()).toEqual([revised, second]);
		const closed = { ...first, text: "", final: true };
		applyLiveCaption(client, closed);
		applyLiveCaption(client, closed);
		expect(captions()).toEqual([second]);
		applyLiveCaption(client, { ...second, text: "", final: true });
		expect(captions()).toEqual([]);
		client.clear();
	});

	test("a closing caption removes only its own connection and leaves other live sources intact", () => {
		const client = new QueryClient();
		const key = keys.meetings.liveScene();
		client.setQueryData(key, scene());
		const partial = {
			meetingId: "mtg",
			sourceId: "one",
			streamId: "old",
			sentenceId: 1,
			text: "partial",
			final: false,
		};
		applyLiveCaption(client, partial);
		applyLiveCaption(client, { ...partial, sourceId: "two" });
		applyLiveCaption(client, { ...partial, streamId: "new" });
		expect(client.getQueryData<MeetingLiveCurrent>(key)?.captions).toHaveLength(3);
		applyLiveCaption(client, { ...partial, final: true, text: "" });
		expect(client.getQueryData<MeetingLiveCurrent>(key)?.captions?.map((caption) => caption.streamId)).toEqual([
			"old",
			"new",
		]);
		applyLiveCaption(client, { ...partial, streamId: "new", final: true, text: "" });
		expect(client.getQueryData<MeetingLiveCurrent>(key)?.captions?.map((caption) => caption.sourceId)).toEqual(["two"]);
		client.clear();
	});

	test("a saved recording note and its realtime echo occupy one timeline slot", () => {
		const client = new QueryClient();
		const key = keys.meetings.liveScene();
		client.setQueryData(key, scene());
		const note = { id: "n1", sourceId: "s", serverAtMs: 4000, text: "周五再确认" };
		const event = { meetingId: "mtg", item: { kind: "note" as const, note } };
		applyLiveItemAdded(client, event);
		applyLiveItemAdded(client, event);
		expect(client.getQueryData<MeetingLiveCurrent>(key)?.notes).toEqual([note]);
		client.clear();
	});
});
