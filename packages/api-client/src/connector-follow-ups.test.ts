import { expect, test } from "vitest";
import { ApiClient } from "./client.ts";
import { createEndpoints } from "./endpoints.ts";

test("connector follow-ups are a read and use separate existing write routes for continuation and quoted chat", async () => {
	const calls: unknown[] = [];
	const api = createEndpoints(
		new ApiClient({
			baseUrl: "https://connectors.test",
			appVersion: "test",
			clientKind: "web",
			tokens: { getAccessToken: () => null, setAccessToken: () => {} },
			fetch: async (url, init) => {
				calls.push([init.method, new URL(url).pathname, init.body ? JSON.parse(String(init.body)) : null]);
				return Response.json({ items: [] });
			},
		}),
	);
	await api.connectorFollowUps(new AbortController().signal);
	expect(calls).toEqual([["GET", "/v1/connectors/follow-ups", null]]);
	await api.continueConnectorRequest("original");
	const message = {
		type: "text",
		body: "Please check",
		clientNonce: "connector-follow-up:id:source",
		replyToId: "quoted",
	} as const;
	await api.sendMessage("private", message);
	expect(calls.slice(1)).toEqual([
		["POST", "/v1/connector-requests/original/continue", null],
		["POST", "/v1/conversations/private/messages", message],
	]);
});
