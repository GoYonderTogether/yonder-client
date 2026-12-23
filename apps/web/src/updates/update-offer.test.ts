import { expect, test, vi } from "vitest";
import { readUpdateOffer, trustedTestFlightUrl } from "./update-offer.ts";

const candidate = { id: "release-99", version: "0.3.99", channel: "stable", platform: "web" };

test("update offers are platform/channel scoped and cannot reload older or untrusted URLs", () => {
	expect(
		readUpdateOffer({ release: { ...candidate, url: "https://invalid.example" } }, "web", "stable", "0.3.98"),
	).toEqual(candidate);
	expect(readUpdateOffer({ release: candidate }, "android", "stable", "0.3.98")).toBeNull();
	expect(readUpdateOffer({ release: candidate }, "web", "stable", "0.3.99")).toBeNull();
	expect(readUpdateOffer({ release: candidate }, "web", "testflight-internal", "0.3.98")).toBeNull();
	expect(readUpdateOffer({ release: null }, "web", "stable", "0.3.98")).toBeNull();
});

test("TestFlight accepts only an exact HTTPS Apple invitation approved by the server", () => {
	const url = "https://testflight.apple.com/join/AbcD1234";
	expect(trustedTestFlightUrl(url)).toBe(url);
	for (const bad of [
		"http://testflight.apple.com/join/AbcD1234",
		"https://testflight.apple.com.example.com/join/AbcD1234",
		"https://testflight.apple.com@evil.example/join/AbcD1234",
		"https://testflight.apple.com/join/AbcD1234?redirect=1",
		"https://testflight.apple.com/join/AbcD1234/extra",
	])
		expect(trustedTestFlightUrl(bad)).toBeUndefined();
	const ios = { ...candidate, platform: "ios", channel: "testflight-internal" };
	expect(readUpdateOffer({ release: ios }, "ios", "testflight-internal", "0.3.98")).toBeNull();
	expect(readUpdateOffer({ release: { ...ios, url } }, "ios", "testflight-internal", "0.3.98")).toEqual({
		...ios,
		url,
	});
});

test.each(["web", "macos", "windows", "android"] as const)(
	"%s accepts a newer stable or beta for beta opt-in, and stable only otherwise",
	(platform) => {
		for (const channel of ["stable", "beta"] as const) {
			const release = { ...candidate, id: channel, platform, channel };
			expect(readUpdateOffer({ release }, platform, "beta", "0.3.98", "beta")).toEqual(release);
			expect(readUpdateOffer({ release }, platform, "stable", "0.3.98")).toEqual(channel === "stable" ? release : null);
			expect(readUpdateOffer({ release }, platform, "beta", release.version, "beta")).toBeNull();
		}
	},
);

test("only an explicit stable check on installed beta permits an older stable Web or desktop build", () => {
	const release = { ...candidate, version: "0.3.97" };
	expect(readUpdateOffer({ release }, "web", "beta", "0.3.98", "beta")).toBeNull();
	expect(readUpdateOffer({ release }, "web", "stable", "0.3.98", "beta")).toEqual(release);
	expect(readUpdateOffer({ release }, "web", "beta", "0.3.98")).toBeNull();
	const android = { ...release, platform: "android" };
	expect(readUpdateOffer({ release: android }, "android", "stable", "0.3.98", "beta")).toBeNull();
});

test("App Store accepts only a strictly newer iOS marketing version and the pinned HTTPS listing", () => {
	const release = {
		id: "ios:stable:1.0.0",
		platform: "ios",
		channel: "stable",
		version: "1.0.0",
		url: "https://apps.apple.com/cn/app/id6829804055",
	};
	expect(readUpdateOffer({ release }, "ios", "stable", "0.3.26120301")).toEqual(release);
	for (const current of ["1.0.0", "1.0.1"]) {
		expect(readUpdateOffer({ release }, "ios", "stable", current, "beta")).toBeNull();
	}
	for (const url of [
		"https://apps.apple.com@evil.example/cn/app/id6829804055",
		"https://apps.apple.com/cn/app/id469337564",
		"https://apps.apple.com/cn/app/id6829804055?extra=1",
		"https://testflight.apple.com/join/AbcD1234",
	]) {
		expect(readUpdateOffer({ release: { ...release, url } }, "ios", "stable", "0.3.26120301")).toBeNull();
	}
});

test("public TestFlight requires the newer matching iOS build and the exact public invitation", () => {
	const release = {
		id: "public-1",
		platform: "ios",
		channel: "testflight-public",
		version: "0.3.26122207",
		build: "26122207.1",
		url: "https://testflight.apple.com/join/8C5Y9KHQ",
	};
	const read = (candidate: unknown) =>
		readUpdateOffer({ release: candidate }, "ios", "testflight-public", "0.3.26122206");
	expect(read(release)).toEqual(release);
	for (const changes of [
		{ version: "0.3.26122206", build: "26122206.1" },
		{ version: "0.4.26122205", build: "26122205.1" },
		{ version: "0.2.26122208", build: "26122208.1" },
		{ build: undefined },
		{ build: "26122208.1" },
		{ build: "26122207" },
		{ build: "26122207.2" },
		{ channel: "testflight-internal" },
		{ channel: "stable" },
		{ platform: "android" },
		{ url: "https://testflight.apple.com/join/Abcd1234" },
		{ url: `${release.url}?redirect=1` },
		{ url: `${release.url}#extra` },
	])
		expect(read({ ...release, ...changes })).toBeNull();
});

test("only the explicitly marked public iOS build overrides stable or beta, never isolated builds", async () => {
	vi.stubGlobal("__YONDER_VERSION__", "0.3.26122206");
	vi.resetModules();
	try {
		const { updateOfferChannel } = await import("./update-offer.ts");
		expect(updateOfferChannel("ios")).toBeNull();
		expect(updateOfferChannel("ios", "beta")).toBe("testflight-internal");
		vi.stubEnv("VITE_YONDER_UPDATE_CHANNEL", "testflight-public");
		expect(updateOfferChannel("ios")).toBeNull();
		vi.stubEnv("VITE_YONDER_TESTFLIGHT_BUILD", "26122205.1");
		expect(updateOfferChannel("ios")).toBeNull();
		vi.stubEnv("VITE_YONDER_TESTFLIGHT_BUILD", "26122206.1");
		expect(updateOfferChannel("ios")).toBe("testflight-public");
		expect(updateOfferChannel("ios", "beta")).toBe("testflight-public");
		expect(updateOfferChannel("android")).toBe("stable");
		vi.stubEnv("VITE_YONDER_ENVIRONMENT", "internal");
		expect(updateOfferChannel("ios")).toBeNull();
	} finally {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
		vi.resetModules();
	}
});
