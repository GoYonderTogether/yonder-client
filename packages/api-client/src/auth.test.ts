import { expect, test } from "vitest";
import { authEndpoints } from "./auth.ts";
import { ApiClient } from "./client.ts";

test("pairing and phone binding use only POST bodies and require the issuing owner, redemption starts a new session", async () => {
	const requests: Array<[string, boolean]> = [];
	const endpoints = authEndpoints(
		new ApiClient({
			baseUrl: "https://api.test",
			clientKind: "web",
			appVersion: "1.0.0",
			tokens: { getAccessToken: () => "current", setAccessToken() {} },
			fetch: async (url, init) => {
				expect(init?.method).toBe("POST");
				const headers = new Headers(init?.headers);
				expect(headers.get("content-type")).toBe("application/json");
				requests.push([String(url), headers.has("authorization")]);
				return Response.json({});
			},
		}),
	);
	await endpoints.trial({ agreeTerms: true });
	await endpoints.createPairing();
	await endpoints.redeemPairing({ agreeTerms: true, code: "one-use" });
	await endpoints.bindPhone({ target: "phone", code: "sms" });
	expect(requests).toEqual([
		["https://api.test/v1/auth/trial", false],
		["https://api.test/v1/auth/pair/create", true],
		["https://api.test/v1/auth/pair/redeem", false],
		["https://api.test/v1/auth/phone/bind", true],
	]);
});
