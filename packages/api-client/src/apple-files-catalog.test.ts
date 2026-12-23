import { expect, test } from "vitest";
import { ApiClient } from "./client.ts";
import { connectorEndpoints } from "./connectors.ts";

test("only an explicit Apple Files capability opts into folder catalog and connection rows", async () => {
	const urls: URL[] = [];
	const api = connectorEndpoints(
		new ApiClient({
			baseUrl: "https://example.invalid",
			clientKind: "shell",
			appVersion: "test",
			tokens: { getAccessToken: () => null, setAccessToken: () => {} },
			fetch: async (url) => {
				urls.push(new URL(url));
				return Response.json({ items: [] });
			},
		}),
	);
	await api.connectorCatalog(true, true);
	await api.connectors(false, false, true);
	await api.connectorCatalog(true, false, true);
	await api.connectors(true, false, true);
	expect(urls.map((url) => url.searchParams.get("appleFiles"))).toEqual([null, null, "1", "1"]);
});
