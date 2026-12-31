import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { appStoreConnectApi } from "./testflight-outer.mjs";
import { Inactive, publicReadiness } from "./testflight-public-readiness.mjs";

const url = "https://testflight.apple.com/join/8C5Y9KHQ";
const env = { BUNDLE_ID: "net.yonderbot.app", MARKETING_VERSION: "0.3.26122301", BUILD_NUMBER: "26122301.1" };
const id = "00000000-1234-4567-8123-123456789abc";
const now = Date.parse("2026-12-23T01:00:00Z");
const html = `<section class="section-header"><div class="beta-status"><span>To join the 小未 beta, open the link on your iPhone, iPad, or Mac after you install TestFlight.</span></div>
<a class="button button-outline" href="itms-beta://testflight.apple.com/join/8C5Y9KHQ" target="_self">View in TestFlight</a></section>
When the testing period is over, you'll no longer be able to open the beta build.`;
function fixture() {
	const train = { type: "preReleaseVersions", id: "train" };
	const group = {
		type: "betaGroups",
		id,
		attributes: {
			name: "公测",
			isInternalGroup: false,
			publicLink: url,
			publicLinkEnabled: true,
			publicLinkLimitEnabled: true,
			publicLinkLimit: 100,
		},
	};
	const build = {
		type: "builds",
		id: "build",
		attributes: {
			version: env.BUILD_NUMBER,
			processingState: "VALID",
			expired: false,
			buildAudienceType: "APP_STORE_ELIGIBLE",
			expirationDate: "2027-01-01T00:00:00Z",
		},
		relationships: { preReleaseVersion: { data: train }, betaGroups: { data: [{ type: "betaGroups", id }] } },
	};
	const state = {
		env: { ...env },
		html,
		group,
		build,
		routes: {
			"/v1/apps": { data: [{ id: "app", attributes: { bundleId: env.BUNDLE_ID } }] },
			"/v1/betaGroups": { data: [group] },
			"/v1/builds": {
				data: [build],
				included: [{ ...train, attributes: { platform: "IOS", version: env.MARKETING_VERSION } }],
			},
			"/v1/builds/build/buildBetaDetail": { data: { attributes: { externalBuildState: "IN_BETA_TESTING" } } },
			[`/v1/betaGroups/${id}/relationships/betaTesters`]: {
				meta: { paging: { total: 99 } },
				data: [{ type: "betaTesters", id: "tester" }],
			},
		},
	};
	const api = appStoreConnectApi("synthetic", async (target, options) => {
		assert.equal(options.method, undefined);
		const path = new URL(target);
		assert.equal(path.origin, "https://api.appstoreconnect.apple.com");
		assert.ok(state.routes[path.pathname]);
		return Response.json(state.routes[path.pathname]);
	});
	state.check = () =>
		publicReadiness(
			api,
			state.env,
			async (target, options) => {
				assert.equal(target, url);
				assert.equal(options.redirect, "error");
				assert.equal(options.headers.Authorization, undefined);
				return {
					status: 200,
					url,
					redirected: false,
					headers: new Headers({ "content-type": "text/html" }),
					text: async () => state.html,
				};
			},
			() => now,
		);
	state.count = state.routes[`/v1/betaGroups/${id}/relationships/betaTesters`].meta.paging;
	return state;
}

test("checks exact assignment and current capacity without exposing tester data", async () => {
	const f = fixture();
	assert.deepEqual(await f.check(), {
		version: env.MARKETING_VERSION,
		build: env.BUILD_NUMBER,
		url,
		groupId: id,
		verifiedAt: "2026-12-23T01:00:00.000Z",
		expiresAt: "2026-12-23T01:30:00.000Z",
	});
	f.build.attributes.expirationDate = "2026-12-23T01:01:00Z";
	assert.equal((await f.check()).expiresAt, "2026-12-23T01:01:00.000Z");
});
test("accepts an invitation still showing the previous product name", async () => {
	const f = fixture();
	f.html = html.replace("小未", "Yonder");
	assert.equal((await f.check()).url, url);
});
test("rejects ambiguous, missing, unrelated or invalid evidence", async () => {
	for (const change of [
		(f) => (f.env.BUNDLE_ID = "other"),
		(f) => (f.env.MARKETING_VERSION = "0.3.26122302"),
		(f) => (f.env.BUILD_NUMBER = "26122301.2"),
		(f) => (f.routes["/v1/builds"].included[0].attributes.version = "0.3.26122201"),
		(f) => (f.routes["/v1/builds"].included[0].attributes.platform = "MAC_OS"),
		(f) => (f.routes["/v1/builds"].links = { next: "more" }),
		(f) => (f.group.id = "bad"),
		(f) => (f.group.attributes.isInternalGroup = true),
		(f) => f.routes["/v1/betaGroups"].data.push(f.group),
		(f) => (f.build.attributes.processingState = "PROCESSING"),
		(f) => (f.build.attributes.version = "26122302.1"),
		(f) => (f.build.relationships.betaGroups.data = []),
		(f) => (f.count.total = null),
		(f) => (f.html = "OK"),
		(f) => (f.html = html.replace("小未", "Other")),
		(f) => (f.html = html.replace("8C5Y9KHQ", "12345678")),
		(f) => (f.routes["/v1/builds/build/buildBetaDetail"].data.attributes.externalBuildState = "UNKNOWN"),
	]) {
		const f = fixture();
		change(f);
		await assert.rejects(f.check());
	}
});
test("confirmed full or closed is distinct from an inconclusive check", async () => {
	for (const change of [
		(f) => (f.count.total = 100),
		(f) => (f.group.attributes.publicLinkEnabled = false),
		(f) => (f.group.attributes.publicLink = `${url}?wrong`),
		(f) => (f.build.attributes.expired = true),
		(f) => (f.build.attributes.expirationDate = "2026-12-22T01:00:00Z"),
		(f) => (f.html = html.replace("To join", "This beta is full. To join")),
		(f) => (f.routes["/v1/builds/build/buildBetaDetail"].data.attributes.externalBuildState = "IN_BETA_REVIEW"),
	]) {
		const f = fixture();
		change(f);
		await assert.rejects(f.check(), Inactive);
	}
});
test("optional complete Apple page on stdin with simulated ASC", {
	skip: process.env.TEST_INVITATION_STDIN !== "1",
}, async () => {
	const f = fixture();
	f.html = readFileSync(0, "utf8");
	await f.check();
});
