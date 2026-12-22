import { afterEach, expect, test, vi } from "vitest";
import { updateDriver } from "../updates/drivers.ts";
import { updateOfferChannel } from "../updates/update-offer.ts";
import { trustedCommerceUrl } from "./commerce-url.ts";
import { apiBaseUrl } from "./config.ts";

afterEach(() => {
	vi.unstubAllEnvs();
});

test("internal shells never fall back to production or a caller-provided server", () => {
	vi.stubEnv("VITE_YONDER_ENVIRONMENT", "internal");
	for (const value of [
		undefined,
		"",
		"http://lab.example",
		"https://yonderbot.net",
		"https://yonder.zethai.cn",
		"https://DL.ZETHAI.CN.",
		"https://a.yonderbot.net:443",
		"https://user@lab.example",
		"https://lab.example/path",
		"https://lab.example?x",
	]) {
		vi.stubEnv("VITE_API_BASE", value);
		expect(() => apiBaseUrl({ shell: true })).toThrow(/isolated/);
	}
	vi.stubEnv("VITE_API_BASE", "https://LAB.example/");
	expect(apiBaseUrl({ shell: true, configuredBase: "https://yonderbot.net" })).toBe("https://lab.example");
	vi.stubEnv("VITE_API_BASE", "http://127.0.0.1:8090");
	expect(apiBaseUrl({ shell: true })).toBe("http://127.0.0.1:8090");
});

test("internal builds do not fetch native updates, offer TestFlight or start payment", async () => {
	vi.stubEnv("VITE_YONDER_ENVIRONMENT", "internal");
	const read = vi.fn();
	for (const platform of ["android", "desktop"] as const) expect(await updateDriver(platform, read).check()).toBeNull();
	expect(read).not.toHaveBeenCalled();
	expect(updateOfferChannel("ios", "beta")).toBeNull();
	expect(updateOfferChannel("web", "stable")).toBeNull();
	expect(trustedCommerceUrl("alipay", "https://openapi.alipay.com/gateway.do?sign=test")).toBeUndefined();
});

test("web storage cannot be reused from a different deployment origin", ({ onTestFinished }) => {
	onTestFinished(() => {
		vi.unstubAllGlobals();
	});
	vi.stubEnv("VITE_YONDER_ENVIRONMENT", "internal");
	vi.stubEnv("VITE_API_BASE", "https://lab.example");
	vi.stubGlobal("location", { origin: "https://yonderbot.net" });
	expect(() => apiBaseUrl({ shell: false })).toThrow(/isolated/);
	vi.stubGlobal("location", { origin: "https://lab.example" });
	expect(apiBaseUrl({ shell: false })).toBe("https://lab.example");
});
