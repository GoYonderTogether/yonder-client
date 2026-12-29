import { expect, test } from "vitest";
import { ApiClient } from "./client.ts";
import { createEndpoints } from "./endpoints.ts";

test("personal records preserve a source ID, selected time window and edits without posting to chat", async () => {
	const calls: { url: URL; method?: string | undefined; body: unknown }[] = [];
	const api = createEndpoints(
		new ApiClient({
			baseUrl: "https://records.test",
			appVersion: "test",
			clientKind: "web",
			tokens: { getAccessToken: () => null, setAccessToken: () => {} },
			fetch: async (url, init) => {
				calls.push({ url: new URL(url), method: init.method, body: init.body ? JSON.parse(String(init.body)) : null });
				return Response.json({});
			},
		}),
	);
	const options = {
		view: "all",
		mode: "media",
		kind: "photo",
		q: "a & b",
		from: "2026-12-21T10:30:00+08:00",
		cursor: "second",
		limit: 50,
	} as const;
	await api.records(options);
	expect(calls[0]?.url.pathname).toBe("/v1/memory/personal-records");
	expect(Object.fromEntries(calls[0]?.url.searchParams ?? [])).toEqual({ ...options, limit: "50" });
	const id = "message:m_1";
	await api.record(id);
	await api.updateRecord(id, { saved: true });
	await api.createRecord({ clientNonce: "nonce", attachmentIds: ["p1", "p2"] });
	await api.updateRecord("note:n1", { location: null, attachmentIds: [], text: "hello" });
	await api.deleteRecord("note:n1");
	await api.memoryRecords({ threadId: "t1" });
	await api.memoryRecord("event:1");
	await api.recordTags();
	await api.changeRecordTag({ action: "pin", name: "weekend" });
	const signal = new AbortController().signal;
	const viewport = { center: { lat: 30, lng: 120 }, zoom: 14, width: 380, height: 300 };
	await api.searchRecordPlaces({ keyword: "Lake" }, signal);
	await api.searchRecordPlaces({ keyword: "", center: viewport.center }, signal);
	await api.recordMap(viewport, signal);
	expect(calls.slice(-3).every((c) => !c.url.search)).toBe(true);
	expect(calls.slice(1).map((c) => [c.method, c.url.pathname, c.body])).toEqual([
		["GET", "/v1/memory/personal-records/message%3Am_1", null],
		["PATCH", "/v1/memory/personal-records/message%3Am_1", { saved: true }],
		["POST", "/v1/memory/personal-records", { clientNonce: "nonce", attachmentIds: ["p1", "p2"] }],
		["PATCH", "/v1/memory/personal-records/note%3An1", { location: null, attachmentIds: [], text: "hello" }],
		["DELETE", "/v1/memory/personal-records/note%3An1", null],
		["GET", "/v1/memory/records", null],
		["GET", "/v1/memory/records/event%3A1", null],
		["GET", "/v1/memory/record-tags", null],
		["POST", "/v1/memory/record-tags", { action: "pin", name: "weekend" }],
		["POST", "/v1/memory/places/search", { keyword: "Lake" }],
		["POST", "/v1/memory/places/search", { keyword: "", center: viewport.center }],
		["POST", "/v1/memory/places/map", viewport],
	]);
});
