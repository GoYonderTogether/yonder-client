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
	expect(Object.fromEntries(calls[0]?.url.searchParams ?? [])).toEqual({ ...options, limit: "50" });
	const id = "message:m_1";
	await api.record(id);
	await api.updateRecord(id, { saved: true });
	await api.createRecord({ clientNonce: "nonce", attachmentIds: ["p1", "p2"] });
	await api.updateRecord("note:n1", { location: null, attachmentIds: [], text: "hello" });
	await api.deleteRecord("note:n1");
	expect(calls.slice(1).map((c) => [c.method, c.url.pathname, c.body])).toEqual([
		["GET", "/v1/memory/records/message%3Am_1", null],
		["PATCH", "/v1/memory/records/message%3Am_1", { saved: true }],
		["POST", "/v1/memory/records", { clientNonce: "nonce", attachmentIds: ["p1", "p2"] }],
		["PATCH", "/v1/memory/records/note%3An1", { location: null, attachmentIds: [], text: "hello" }],
		["DELETE", "/v1/memory/records/note%3An1", null],
	]);
});
