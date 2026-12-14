import assert from "node:assert/strict";
import { test } from "node:test";
import { appleMarketing } from "./apple-marketing.mjs";
import { appStoreConnectApi } from "./testflight-outer.mjs";

const beta = "betaAppLocalizations";
const store = "appStoreVersionLocalizations";
const target = "https://yonderbot.net";
const app = "/v1/apps/app";
const versions = `${app}/appStoreVersions`;
const betaPath = `${app}/${beta}`;
const storePath = `/v1/appStoreVersions/version/${store}`;
const version = {
	type: "appStoreVersions",
	id: "version",
	attributes: { platform: "IOS", appVersionState: "PREPARE_FOR_SUBMISSION" },
};
const row = (type, id, locale, marketingUrl) => ({ type, id, attributes: { locale, marketingUrl } });

function mock({ apps, candidates, fail, stale, next, betaResponse, locale = "en-US" } = {}) {
	const reads = [];
	const writes = [];
	const logs = [];
	const rows = [
		row(beta, "one", locale, null),
		row(beta, "two", "zh-Hans", "https://private.invalid/?token=private"),
		row(store, "three", "fr-FR", target),
		row(store, "four", "ja", `${target}/`),
	];
	const api = appStoreConnectApi("unused", async (url, options) => {
		const { pathname, searchParams } = new URL(url);
		if (options.method) {
			const body = JSON.parse(options.body);
			const { data } = body;
			writes.push([options.method, pathname, body]);
			if (fail === data.id)
				return Response.json({ errors: [{ code: "PRIVATE_CODE", detail: "private" }] }, { status: 403 });
			if (!stale) rows.find((item) => item.id === data.id).attributes.marketingUrl = data.attributes.marketingUrl;
			return Response.json({ data });
		}
		reads.push([pathname, Object.fromEntries(searchParams)]);
		switch (pathname) {
			case "/v1/apps":
				return Response.json({ data: apps ?? [{ id: "app", attributes: { bundleId: "net.yonderbot.app" } }] });
			case versions:
				return Response.json({ data: candidates ?? [version], links: { next } });
			case betaPath:
				if (betaResponse) return betaResponse.clone();
				return searchParams.has("cursor")
					? Response.json({ data: [rows[1]] })
					: Response.json({
							data: [rows[0]],
							links: { next: `https://api.appstoreconnect.apple.com${betaPath}?cursor=a%2Bb` },
						});
			case storePath:
				return Response.json({ data: rows.slice(2) });
			default:
				throw new Error("unexpected endpoint");
		}
	});
	return { reads, writes, logs, run: (mode) => appleMarketing(api, mode, (line) => logs.push(line)) };
}

const patch = (type, id) => [
	"PATCH",
	`/v1/${type}/${id}`,
	{ data: { type, id, attributes: { marketingUrl: target } } },
];

test("default dryrun reads only exact app, editable iOS version and existing locale URLs", async () => {
	const { run, reads, writes, logs } = mock();
	assert.equal(await run(), true);
	const fields = (type) => ({ [`fields[${type}]`]: "locale,marketingUrl", limit: "200" });
	assert.deepEqual(reads, [
		["/v1/apps", { "filter[bundleId]": "net.yonderbot.app", "fields[apps]": "bundleId", limit: "2" }],
		[betaPath, fields(beta)],
		[betaPath, { ...fields(beta), cursor: "a+b" }],
		[
			versions,
			{
				"filter[platform]": "IOS",
				"filter[appVersionState]": "PREPARE_FOR_SUBMISSION",
				"fields[appStoreVersions]": "platform,appVersionState",
				limit: "2",
			},
		],
		[storePath, fields(store)],
	]);
	assert.deepEqual(logs, [
		"TestFlight check en-US missing",
		"TestFlight check zh-Hans different",
		"App Store check fr-FR match",
		"App Store check ja different",
	]);
	await assert.rejects(run("APPLY"));
	assert.deepEqual(writes, []);
});

test("apply patches only differing marketingUrl fields, verifies both lists and is idempotent", async () => {
	const { run, writes, reads, logs } = mock();
	assert.equal(await run("apply"), true);
	assert.deepEqual(writes, [patch(beta, "one"), patch(beta, "two"), patch(store, "four")]);
	assert.equal(reads.filter(([path]) => path === betaPath).length, 4);
	assert.equal(reads.filter(([path]) => path === storePath).length, 2);
	assert.ok(logs.includes("TestFlight verify zh-Hans updated"));
	assert.ok(logs.includes("App Store verify fr-FR match"));
	assert.equal(await run("apply"), true);
	assert.equal(writes.length, 3);
});

test("a rejected patch allows other locales and both readbacks without leaking responses", async () => {
	const { run, logs, writes } = mock({ fail: "one", locale: "private\n::warning::private" });
	assert.equal(await run("apply"), false);
	assert.equal(writes.length, 3);
	assert.ok(logs.includes("TestFlight patch unknown HTTP 403"));
	assert.ok(logs.includes("TestFlight verify zh-Hans updated"));
	assert.ok(logs.includes("App Store verify ja updated"));
	assert.doesNotMatch(logs.join(" "), /private|warning|https|\n/i);
});

test("successful PATCH responses cannot substitute for a matching readback", async () => {
	const { run, logs } = mock({ stale: true });
	assert.equal(await run("apply"), false);
	assert.ok(logs.includes("TestFlight verify en-US unverified"));
	assert.ok(logs.includes("App Store verify ja unverified"));
	assert.doesNotMatch(logs.join(" "), /updated/);
});

test("empty, unreadable or malformed TestFlight lists allow only existing App Store updates", async () => {
	for (const betaResponse of [
		Response.json({ data: [] }),
		Response.json({ errors: [{ detail: "private" }] }, { status: 403 }),
		Response.json({ data: [row(beta, "..", "en-US", null)] }),
		Response.json({ data: [row(store, "four", "ja", null)] }),
	]) {
		const { run, logs, writes } = mock({ betaResponse });
		assert.equal(await run("apply"), false);
		assert.deepEqual(writes, [patch(store, "four")]);
		assert.ok(logs.includes("App Store verify ja updated"));
		assert.doesNotMatch(logs.join(" "), /private/);
	}
});

test("missing, ambiguous or ineligible versions block only App Store writes", async () => {
	for (const options of [
		{ candidates: [] },
		{ candidates: [version, version] },
		{ next: "more" },
		{ candidates: [{ ...version, attributes: { ...version.attributes, platform: "MAC_OS" } }] },
		{ candidates: [{ ...version, attributes: { ...version.attributes, appVersionState: "IN_REVIEW" } }] },
	]) {
		const { run, reads, writes } = mock(options);
		assert.equal(await run("apply"), false);
		assert.deepEqual(writes, [patch(beta, "one"), patch(beta, "two")]);
		assert.ok(!reads.some(([path]) => path === storePath));
	}
});

test("no app or a mismatched or ambiguous bundle blocks all further requests", async () => {
	const exact = { id: "app", attributes: { bundleId: "net.yonderbot.app" } };
	for (const apps of [[], [{ id: "other", attributes: { bundleId: "net.yonderbot.ios" } }], [exact, exact]]) {
		const { run, reads, writes } = mock({ apps });
		await assert.rejects(run("apply"));
		assert.equal(reads.length, 1);
		assert.deepEqual(writes, []);
	}
});
