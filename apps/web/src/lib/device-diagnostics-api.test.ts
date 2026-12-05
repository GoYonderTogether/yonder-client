import { ApiClient, createEndpoints } from "@yonder/api-client";
import { expect, test } from "vitest";
import { runDiagnosticsTool } from "./device-diagnostics-api.ts";

test("the calendar probe uses the signed-in gateway without sending a chat message", async () => {
	let enabled = false;
	const arguments_ = { deviceId: "dev_00000000000000000000000001", from: "2026-12-03", to: "2026-12-03" };
	const requests: string[] = [];
	const client = new ApiClient({
		baseUrl: "https://example.invalid",
		clientKind: "shell",
		appVersion: "1.0",
		tokens: { getAccessToken: () => "test-token", setAccessToken() {} },
		fetch: async (url, options) => {
			const path = new URL(url).pathname;
			requests.push(path);
			expect(new Headers(options.headers).get("Authorization")).toBe("Bearer test-token");
			if (path === "/v1/device-diagnostics/access") return Response.json({ enabled });
			expect(path).toBe(`/v1/devices/${arguments_.deviceId}/connector-calendar-probe`);
			expect(options.method).toBe("POST");
			expect(JSON.parse(String(options.body))).toEqual({ from: arguments_.from, to: arguments_.to });
			return Response.json({ result: { count: 1, more: false, privateDetails: "omitted" } });
		},
	});
	const run = () =>
		runDiagnosticsTool(
			createEndpoints(client),
			client,
			{ name: "device_connector_calendar_probe", arguments: arguments_ },
			new AbortController().signal,
		);
	await expect(run()).resolves.toEqual({ error: "Developer diagnostics are disabled for this account." });
	expect(requests).toEqual(["/v1/device-diagnostics/access"]);
	enabled = true;
	await expect(run()).resolves.toEqual({ result: { count: 1, more: false } });
});
