import { describe, expect, test, vi } from "vitest";
import { attestSameHostTargets, isValidBridgePort } from "./host-bridge-runtime.tsx";

describe("host-bridge-runtime", () => {
	test("accepts only loopback ports inside 45974..45979", () => {
		expect(isValidBridgePort(45973)).toBe(false);
		expect(isValidBridgePort(45974)).toBe(true);
		expect(isValidBridgePort(45979)).toBe(true);
		expect(isValidBridgePort(45980)).toBe(false);
		expect(isValidBridgePort(45974.5)).toBe(false);
	});

	test("mints one challenge and posts to unique valid loopback ports only", async () => {
		const createChallenge = vi.fn(async () => ({ challengeId: "chg_1", webToken: "tok_secret" }));
		const fetchImpl = vi.fn(async (url: string | URL | Request) => {
			const href = String(url);
			return new Response("{}", { status: href.includes(":45975") ? 200 : 403 });
		}) as unknown as typeof fetch;

		const matched = await attestSameHostTargets(
			[
				{ deviceId: "dev_bad", sessionId: "ses_bad", port: 8080, bridgeId: "brg_bad" },
				{ deviceId: "dev_mac1", sessionId: "ses_1", port: 45974, bridgeId: "brg_1" },
				{ deviceId: "dev_mac2", sessionId: "ses_2", port: 45975, bridgeId: "brg_2" },
				{ deviceId: "dev_dup", sessionId: "ses_3", port: 45975, bridgeId: "brg_2" },
			],
			createChallenge,
			fetchImpl,
		);

		expect(matched).toBe(true);
		expect(createChallenge).toHaveBeenCalledOnce();
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(fetchImpl).toHaveBeenCalledWith(
			"http://127.0.0.1:45975/v1/bridge/attest",
			expect.objectContaining({
				method: "POST",
				body: JSON.stringify({ challengeId: "chg_1", webToken: "tok_secret" }),
			}),
		);
	});
});
