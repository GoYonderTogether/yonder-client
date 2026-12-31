import assert from "node:assert/strict";
import test from "node:test";
import { buildEnvironment, nativePlan } from "./internal-native.mjs";

const env = { VITE_YONDER_ENVIRONMENT: "internal", VITE_API_BASE: "https://lab.example.org" };

test("requires explicit isolated origin and blocks mobile production IDs", () => {
	for (const platform of ["android", "linux", "constructor"]) {
		assert.throws(() => nativePlan(platform, env));
	}
	assert.throws(() => nativePlan("macos", { VITE_API_BASE: env.VITE_API_BASE }));
	for (const url of [undefined, "https://yonderbot.net", "https://dl.zethai.cn", "https://test.invalid/?a"]) {
		assert.throws(() => nativePlan("windows", { ...env, VITE_API_BASE: url }));
	}
});

test("origin binds native storage, CSP and update boundary", () => {
	for (const platform of ["windows", "macos"]) {
		const { config } = nativePlan(platform, env);
		assert.equal(config.productName, "小未内测");
		assert.equal(config.app.windows[0].title, config.productName);
		const local = nativePlan(platform, { ...env, VITE_API_BASE: "http://127.0.0.1:8098" });
		assert.notEqual(config.identifier, local.config.identifier);
		assert.match(config.identifier, /^dev\.yonder\.desktop\.internal\.x[0-9a-f]{16}$/);
		assert.match(config.app.security.csp, /https:\/\/lab\.example\.org wss:\/\/lab\.example\.org/);
		assert.match(local.config.app.security.csp, /ws:\/\/127\.0\.0\.1:8098/);
		assert.doesNotMatch(
			JSON.stringify(config.app.security),
			/updater|update-testflight|device-download|zethai|yonderbot/,
		);
		assert.equal(config.plugins.updater, null);
		assert.equal(config.bundle.createUpdaterArtifacts, false);
	}
});

test("clean subprocess environment ignores production signing and debug overrides", () => {
	const plan = nativePlan("macos", env);
	const result = buildEnvironment(plan, {
		APPLE_SIGNING_IDENTITY: "never",
		TAURI_SIGNING_PRIVATE_KEY: "never",
		TAURI_CONFIG: "never",
		YONDER_LOCAL_DEBUG_PROFILE: "never",
		VITE_YONDER_DEV_AUTOLOGIN: "never",
	});
	assert.equal(result.CARGO_NET_OFFLINE, "true");
	assert.equal(result.YONDER_INTERNAL_DESKTOP_ID, plan.config.identifier);
	assert.equal(result.VITE_API_BASE, plan.origin);
	assert.equal(result.VITE_YONDER_DEV_AUTOLOGIN, "0");
	assert.doesNotMatch(JSON.stringify(result), /never/);
});

test("iOS planning emits an isolated simulator configuration without signing or production entitlements", () => {
	const plan = nativePlan("ios", env);
	assert.equal(plan.simulatorOnly, true);
	assert.equal(plan.devAutoLogin, false);
	assert.equal(plan.signing, false);
	assert.match(plan.config.identifier, /^dev\.yonder\.ios\.internal\.x/);
	assert.doesNotMatch(JSON.stringify(plan.config), /net\.yonderbot|zethai|update-testflight|yonder-notifications/);
	assert.throws(() => nativePlan("ios", { ...env, VITE_API_BASE: "http://127.0.0.1:8098" }));
});
