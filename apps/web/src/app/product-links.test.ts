import { SETTINGS_CATALOG } from "@yonder/protocol";
import { expect, test } from "vitest";
import { productTarget } from "./product-links.ts";

const base = "https://yonderbot.net/open/";
test("each registered settings panel resolves; an inline switch is not a navigation target", () => {
	for (const [id, entry] of Object.entries(SETTINGS_CATALOG)) {
		const target = productTarget(base + id, "bot_1");
		if (entry.mode === "inline") {
			expect(target).toBeNull();
			continue;
		}
		expect(target?.path).toBe(`/me/${entry.path.replace(":bot", "bot_1")}`);
		if ("connectorId" in entry) expect(target?.connectorId).toBe(entry.connectorId);
	}
});
test("unknown URLs and changes of authority are not commands", () => {
	for (const url of [
		"https://user@yonderbot.net/open/devices",
		"https://yonderbot.net.example/open/memory",
		`${base}delete`,
		`${base}devices?do=logout`,
		`${base}chat/a/b/c`,
		`${base}bot-profile`,
		"javascript:alert(1)",
	])
		expect(productTarget(url)).toBeNull();
	expect(productTarget(`${base}chat/cnv_1/msg_1`)).toEqual({ conversation: "cnv_1", message: "msg_1" });
});

test("recording links parse exact mtg ULID and canonical non-negative safe integer startMs", () => {
	const recordingId = "mtg_01ARZ3NDEKTSV4RRFFQ69G5FAV";
	expect(productTarget(`${base}recording/${recordingId}/0`)).toEqual({ recordingId, startMs: 0 });
	expect(productTarget(`${base}recording/${recordingId}/12345`)).toEqual({ recordingId, startMs: 12345 });
	expect(productTarget(`${base}recording/${recordingId}/${Number.MAX_SAFE_INTEGER}`, "bot_1")).toEqual({
		recordingId,
		startMs: Number.MAX_SAFE_INTEGER,
	});
});

test("recording links reject malformed ids, timestamps, extra components, cross-origin URLs, and normalization", () => {
	const recordingId = "mtg_01ARZ3NDEKTSV4RRFFQ69G5FAV";
	const valid = `${base}recording/${recordingId}/1234`;
	for (const url of [
		`${base}recording/${recordingId}`,
		`${base}recording/${recordingId}/`,
		`${base}recording/${recordingId}/1234/`,
		`${base}recording/${recordingId}/1234/extra`,
		`${base}recording/${recordingId}/00`,
		`${base}recording/${recordingId}/01`,
		`${base}recording/${recordingId}/-1`,
		`${base}recording/${recordingId}/-0`,
		`${base}recording/${recordingId}/+1`,
		`${base}recording/${recordingId}/1.5`,
		`${base}recording/${recordingId}/1e3`,
		`${base}recording/${recordingId}/0x10`,
		`${base}recording/${recordingId}/9007199254740992`,
		`${base}recording/${recordingId}/12 3`,
		`${valid} `,
		` ${valid}`,
		`${valid}\n`,
		`${valid}?`,
		`${valid}?t=1`,
		`${valid}#`,
		`${valid}#section`,
		`${base}recording/rec_01ARZ3NDEKTSV4RRFFQ69G5FAV/1234`,
		`${base}recording/mtg_01ARZ3NDEKTSV4RRFFQ69G5FA/1234`,
		`${base}recording/mtg_01ARZ3NDEKTSV4RRFFQ69G5FAVA/1234`,
		`${base}recording/mtg_01arz3ndektsv4rrffq69g5fav/1234`,
		`${base}recording/mtg_01ARZ3NDEKTSV4RRFFQ69G5FAI/1234`,
		`${base}recording/mtg_01ARZ3NDEKTSV4RRFFQ69G5FAL/1234`,
		`${base}recording/mtg_01ARZ3NDEKTSV4RRFFQ69G5FAO/1234`,
		`${base}recording/mtg_01ARZ3NDEKTSV4RRFFQ69G5FAU/1234`,
		`${base}recording/mtg_81ARZ3NDEKTSV4RRFFQ69G5FAV/1234`,
		`${base}chat/../recording/${recordingId}/1234`,
		`${base}recording/./${recordingId}/1234`,
		`${base}/recording/${recordingId}/1234`,
		`${base}recording/mtg%5f01ARZ3NDEKTSV4RRFFQ69G5FAV/1234`,
		`${base}recording/${recordingId}/%31%32`,
		`https://yonderbot.net\\open\\recording\\${recordingId}\\1234`,
		`http://yonderbot.net/open/recording/${recordingId}/1234`,
		`https://yonderbot.net:443/open/recording/${recordingId}/1234`,
		`HTTPS://yonderbot.net/open/recording/${recordingId}/1234`,
		`https://YONDERBOT.NET/open/recording/${recordingId}/1234`,
		`https://user@yonderbot.net/open/recording/${recordingId}/1234`,
		`https://yonderbot.net.example/open/recording/${recordingId}/1234`,
	])
		expect(productTarget(url), url).toBeNull();
});
