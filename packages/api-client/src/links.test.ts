import { expect, test } from "vitest";
import { ApiClient } from "./client.ts";
import { createEndpoints } from "./endpoints.ts";

test("only public reads omit the owner token, and only creation includes the chosen text", async () => {
	const calls: unknown[] = [];
	const api = createEndpoints(
		new ApiClient({
			baseUrl: "https://links.test",
			appVersion: "test",
			clientKind: "web",
			tokens: { getAccessToken: () => "owner", setAccessToken: () => {} },
			fetch: async (url, init) => {
				calls.push([
					init.method,
					new URL(url).pathname,
					new Headers(init.headers).has("authorization"),
					init.body ? JSON.parse(String(init.body)) : null,
				]);
				return Response.json({});
			},
		}),
	);
	const input = { source: { kind: "messages" as const, messageIds: ["1", "2"] }, text: "one\n\ntwo" };
	await api.createShareLink(input);
	await api.readShareLink("a/b");
	await api.listShareLinks();
	await api.revokeShareLink("a/b");
	expect(calls).toEqual([
		["POST", "/v1/links", true, input],
		["GET", "/v1/links/a%2Fb", false, null],
		["GET", "/v1/links", true, null],
		["DELETE", "/v1/links/a%2Fb", true, null],
	]);
});
