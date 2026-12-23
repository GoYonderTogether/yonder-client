// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { readingBody } from "../app/composer-quote.tsx";
import { recordingSentenceHash } from "../app/product-links.ts";
import { previewText, selectedSource } from "./reference-preview.tsx";

const recordingId = "mtg_0123456789ABCDEFGHJKMNPQRS";
const recordingHref = `https://yonderbot.net/open/recording/${recordingId}/80000`;
const href = "https://yonderbot.net/open/chat/c1/m1";

test("recording preview requires a unique exact sentence in the named recording", async () => {
	const sentence = "00:01:20.000–00:01:22.000 第1段说话人1：改到西门";
	const meeting = vi.fn().mockResolvedValue({ id: recordingId, batches: [{ state: "completed", text: sentence }] });
	const api = { meeting, messages: vi.fn() };
	const versionedHref = `${recordingHref}?v=${recordingSentenceHash("改到西门")}`;
	expect(await previewText(api, recordingHref)).toBe("改到西门");
	expect(await previewText(api, versionedHref)).toBe("改到西门");
	// Final transcript rewrite at the same timestamp must fail closed instead of showing drifted text.
	meeting.mockResolvedValueOnce({
		id: recordingId,
		batches: [{ state: "completed", text: "00:01:20.000–00:01:22.000 第1段说话人1：改到南门" }],
	});
	expect(await previewText(api, versionedHref)).toBeNull();
	expect(await previewText(api, recordingHref.replace("80000", "80001"))).toBeNull();
	meeting.mockResolvedValue({ id: recordingId, batches: [], transcript: `${sentence}\n${sentence}` });
	expect(await previewText(api, recordingHref)).toBeNull();
	expect(await previewText(api, recordingHref.replace("80000", "-1"))).toBeNull();
	expect(meeting).toHaveBeenCalledTimes(5);
});

test("preview never marks history read, guesses a nearby message or reveals recalled text", async () => {
	const messages = vi
		.fn()
		.mockResolvedValueOnce({ items: [], nextCursor: "next", hasMore: true })
		.mockResolvedValue({ items: [{ id: "m1", conversationId: "c1", body: "西门" }] });
	const api = { messages, meeting: vi.fn() };
	expect(await previewText(api, href)).toBe("西门");
	expect(messages.mock.calls).toEqual([
		["c1", undefined, { markRead: false }],
		["c1", "next", { markRead: false }],
	]);
	for (const m of [{ conversationId: "c2" }, { recalled: {} }, { streaming: true }, { id: "m2" }]) {
		messages.mockResolvedValue({ items: [{ id: "m1", conversationId: "c1", body: "secret", ...m }] });
		expect(await previewText(api, href)).toBeNull();
	}
});
test("only selected text inside the preview can be quoted", () => {
	const p = document.createElement("p");
	p.textContent = "西门和东门";
	document.body.append(p);
	const range = document.createRange();
	range.setStart(p.firstChild ?? p, 0);
	range.setEnd(p.firstChild ?? p, 2);
	window.getSelection()?.addRange(range);
	expect(selectedSource(p, "西门和东门")).toBe("西门");
	expect(selectedSource(document.createElement("p"), "另一条原文")).toBe("另一条原文");
	expect(readingBody({ label: "原文", href, text: "西门\n下午" }, "")).toBe(`> 西门\n> 下午\n[原文](${href})\n\n`);
	window.getSelection()?.removeAllRanges();
	p.remove();
});

test("merged transcript decides uniqueness and supersedes stale batches", async () => {
	const line = "00:01:20.000–00:01:22.000 第1段说话人1：";
	const record = {
		id: recordingId,
		batches: [{ state: "completed", text: `${line}甲` }],
		transcript: `${line}甲\n${line}[Aux] 乙`,
	};
	const api = { meeting: vi.fn().mockResolvedValue(record), messages: vi.fn() };
	const versioned = (text: string) => `${recordingHref}?v=${recordingSentenceHash(text)}`;
	expect.soft(await previewText(api, recordingHref)).toBeNull();
	expect.soft(await previewText(api, versioned("[Aux] 乙"))).toBe("[Aux] 乙");
	expect(await previewText(api, versioned("甲"))).toBe("甲");
	record.transcript = `${line}丙`;
	expect(await previewText(api, versioned("甲"))).toBeNull();
});

test("a recording re-read never reuses the previous result after access loss or deletion", async () => {
	const meeting = vi.fn().mockResolvedValueOnce({
		id: recordingId,
		batches: [],
		transcript: "00:01:20.000–00:01:22.000 归属待确认：[Aux] 乙",
	});
	const api = { meeting, messages: vi.fn() };
	expect(await previewText(api, recordingHref)).toBe("[Aux] 乙");
	for (const status of [403, 404]) {
		meeting.mockRejectedValueOnce({ status });
		await expect(previewText(api, recordingHref)).rejects.toMatchObject({ status });
	}
	expect(meeting).toHaveBeenCalledTimes(3);
});
