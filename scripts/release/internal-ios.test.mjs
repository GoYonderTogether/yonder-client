import assert from "node:assert/strict";
import test from "node:test";
import { iosFrameworks, simulatorConfig } from "./internal-ios.mjs";
import { nativePlan } from "./internal-native.mjs";

const plan = nativePlan("ios", { VITE_YONDER_ENVIRONMENT: "internal", VITE_API_BASE: "https://isolated.example.test" });
test("iOS simulator bundles only isolated Web assets and omits distribution settings", () => {
	const config = simulatorConfig(plan);
	assert.equal(config.productName, "小未内测");
	assert.equal(config.app.windows[0].title, config.productName);
	assert.match(config.identifier, /^dev\.yonder\.ios\.internal\.x[a-f0-9]{16}$/);
	assert.equal(config.build.frontendDist, "../../../dist");
	assert.equal(config.bundle.active, false);
	assert.ok(config.app.security.capabilities.includes("apple-resources"));
	assert.ok(!config.app.security.capabilities.includes("disk-access-settings"));
	assert.doesNotMatch(JSON.stringify(config), /net\.yonderbot|notifications:|updater:|aps-environment|entitlements/);
});
test("iOS simulator refuses production, wrong application scope, signing or dev login", () => {
	for (const change of [
		{ origin: "https://yonderbot.net" },
		{ origin: "https://second.example.test" },
		{ signing: true },
		{ devAutoLogin: true },
		{ platform: "macos" },
	]) {
		assert.throws(() => simulatorConfig({ ...plan, ...change }));
	}
});

test("direct iOS device and simulator links include the Apple place search frameworks", () => {
	for (const framework of ["CoreLocation", "MapKit"]) {
		assert.equal(iosFrameworks.filter((name) => name === framework).length, 1, framework);
	}
});
