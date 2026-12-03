import { expect, test } from "vitest";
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
