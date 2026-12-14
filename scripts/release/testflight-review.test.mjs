import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { appStoreConnectApi } from "./testflight-outer.mjs";
import { reviewStable, verifyReceipt } from "./testflight-review.mjs";

const sha = "a".repeat(40);
const tag = "v0.3.26121501";
const receipt = { bundleId: "net.yonderbot.app", version: tag.slice(1), buildNumber: "26121501.1", sha };
const whatsNew = "请测试聊天截图中的日程识别与修改，使用示例内容，避免上传个人信息。";
const relationships = { build: { data: { type: "builds", id: "stable" } } };

function fixture(overrides = {}) {
	const state = {
		group: {
			name: "公测",
			isInternalGroup: false,
			publicLinkEnabled: true,
			publicLinkLimitEnabled: true,
			publicLinkLimit: 100,
		},
		build: {
			version: receipt.buildNumber,
			processingState: "VALID",
			buildAudienceType: "APP_STORE_ELIGIBLE",
			expired: false,
			usesNonExemptEncryption: false,
		},
		train: { version: receipt.version, platform: "IOS" },
		assigned: false,
		notify: false,
		review: null,
		external: "READY_FOR_BETA_SUBMISSION",
		notes: null,
		...overrides,
	};
	const writes = [];
	const calls = [];
	const api = appStoreConnectApi(
		() => "test-key",
		async (url, options) => {
			const { pathname, searchParams } = new URL(url);
			calls.push({ pathname, searchParams });
			const json = (data, extra = {}) => Response.json({ data, ...extra });
			if (options.method) {
				const { data } = JSON.parse(options.body);
				writes.push({ method: options.method, pathname, data });
				switch (pathname) {
					case "/v1/betaBuildLocalizations":
					case "/v1/betaBuildLocalizations/zh":
						state.notes = data.attributes.whatsNew;
						break;
					case "/v1/buildBetaDetails/detail":
						state.notify = data.attributes.autoNotifyEnabled;
						break;
					case "/v1/builds/stable/relationships/betaGroups":
						if (!state.unconfirmed) state.assigned = true;
						if (state.autoApproved) state.external = "IN_BETA_TESTING";
						return new Response(null, { status: 204 });
					case "/v1/betaAppReviewSubmissions":
						if (state.problem) return Response.json({ errors: [state.problem] }, { status: 422 });
						if (!state.stale) state.review = "WAITING_FOR_REVIEW";
						break;
					default:
						throw new Error("Unexpected write");
				}
				return json(data);
			}
			switch (pathname) {
				case "/v1/apps":
					return json([{ id: "app", attributes: { bundleId: receipt.bundleId } }]);
				case "/v1/betaGroups":
					return json([{ id: "public", attributes: state.group }], state.duplicate ? { links: { next: "more" } } : {});
				case "/v1/betaGroups/public/builds":
					return json(state.assigned ? [{ id: "stable" }] : [], state.partial ? { links: { next: "more" } } : {});
				case "/v1/builds": {
					if (state.processing) {
						state.processing = false;
						return json([{ attributes: { ...state.build, processingState: "PROCESSING" } }]);
					}
					const build = {
						id: "stable",
						attributes: state.build,
						relationships: {
							preReleaseVersion: { data: { id: "train" } },
							betaGroups: state.omitted ? undefined : { data: state.assigned ? [{ id: "public" }] : [] },
						},
					};
					return json(state.ambiguous ? [build, build] : [build], {
						included: [{ type: "preReleaseVersions", id: "train", attributes: state.train }],
					});
				}
				case "/v1/builds/stable/buildBetaDetail":
					return json({
						id: "detail",
						attributes: { externalBuildState: state.external, autoNotifyEnabled: state.notify },
					});
				case "/v1/builds/stable/betaAppReviewSubmission":
					return state.review
						? json({ attributes: { betaReviewState: state.review } })
						: new Response(null, { status: 404 });
				case "/v1/builds/stable/betaBuildLocalizations":
					return json(state.notes ? [{ id: "zh", attributes: { locale: "zh-Hans", whatsNew: state.notes } }] : []);
				default:
					throw new Error("Unexpected read");
			}
		},
	);
	return { state, calls, writes, run: () => reviewStable(api, receipt, tag, sha, async () => {}) };
}

test("promoted tag and upload receipt must match before any Apple request", () => {
	for (const override of [
		{ sha: "b".repeat(40) },
		{ buildNumber: "26121501" },
		{ version: "1.0.0" },
		{ bundleId: "net.yonderbot.ios" },
	]) {
		assert.throws(() => verifyReceipt({ ...receipt, ...override }, tag, sha), /does not match/);
	}
	assert.throws(() => verifyReceipt(receipt, tag, sha.slice(0, 12)), /does not match/);
});

test("exact eligible build, approved notes, notification, existing group and one Beta App Review submission", async () => {
	const { run, calls, writes } = fixture({ processing: true });
	const result = await run();
	assert.equal(result.review, "WAITING_FOR_REVIEW");
	assert.doesNotMatch(JSON.stringify(result), /test-key|publicLink|whatsNew/);
	const query = (path) => calls.find(({ pathname }) => pathname === path).searchParams;
	assert.equal(query("/v1/apps").get("filter[bundleId]"), receipt.bundleId);
	assert.equal(query("/v1/builds").get("filter[version]"), receipt.buildNumber);
	assert.equal(query("/v1/builds").get("filter[preReleaseVersion.platform]"), "IOS");
	assert.equal(query("/v1/builds").get("filter[app]"), "app");
	assert.equal(query("/v1/betaGroups").get("filter[app]"), "app");
	assert.equal(query("/v1/betaGroups").get("filter[name]"), "公测");
	assert.deepEqual(writes, [
		{
			method: "POST",
			pathname: "/v1/betaBuildLocalizations",
			data: { type: "betaBuildLocalizations", attributes: { locale: "zh-Hans", whatsNew }, relationships },
		},
		{
			method: "PATCH",
			pathname: "/v1/buildBetaDetails/detail",
			data: { type: "buildBetaDetails", id: "detail", attributes: { autoNotifyEnabled: true } },
		},
		{
			method: "POST",
			pathname: "/v1/builds/stable/relationships/betaGroups",
			data: [{ type: "betaGroups", id: "public" }],
		},
		{
			method: "POST",
			pathname: "/v1/betaAppReviewSubmissions",
			data: { type: "betaAppReviewSubmissions", relationships },
		},
	]);
	await run();
	assert.equal(writes.length, 4);
});

test("pending, approved or already externally testing is idempotent, including automatic approval after assignment", async () => {
	for (const flags of [
		{ review: "WAITING_FOR_REVIEW" },
		{ review: "IN_REVIEW" },
		{ review: "APPROVED" },
		{ external: "IN_BETA_TESTING" },
		{ external: "WAITING_FOR_BETA_REVIEW" },
		{ external: "BETA_APPROVED" },
	]) {
		const { run, writes } = fixture({ assigned: true, notify: true, ...flags });
		await run();
		assert.deepEqual(writes, []);
	}
	const { run, writes } = fixture({ autoApproved: true, notes: "old", notify: true });
	assert.equal((await run()).external, "IN_BETA_TESTING");
	assert.deepEqual(
		writes.map(({ method, pathname }) => [method, pathname]),
		[
			["PATCH", "/v1/betaBuildLocalizations/zh"],
			["POST", "/v1/builds/stable/relationships/betaGroups"],
		],
	);
});

test("fail closed on wrong group, scope, train, audience, expiry, export or rejection", async () => {
	for (const key of ["buildAudienceType", "expired", "usesNonExemptEncryption", "processingState", "version"]) {
		const { run, writes, state } = fixture();
		state.build[key] = key === "buildAudienceType" ? "INTERNAL_ONLY" : null;
		await assert.rejects(run);
		assert.deepEqual(writes, []);
	}
	for (const key of ["name", "isInternalGroup", "publicLinkEnabled", "publicLinkLimitEnabled", "publicLinkLimit"]) {
		const { run, writes, state } = fixture();
		state.group[key] = key === "publicLinkLimit" ? 101 : null;
		await assert.rejects(run, /公测/);
		assert.deepEqual(writes, []);
	}
	for (const flags of [
		{ duplicate: true },
		{ ambiguous: true },
		{ train: { version: "1.0.0", platform: "IOS" } },
		{ external: "MISSING_EXPORT_COMPLIANCE" },
		{ review: "REJECTED" },
		{ external: "BETA_REJECTED" },
	]) {
		const { run, writes } = fixture(flags);
		await assert.rejects(run);
		assert.deepEqual(writes, []);
	}
});

test("missing confirmations never count as success or trigger a second submission", async () => {
	for (const flags of [{ unconfirmed: true }, { stale: true }]) {
		const { run, writes } = fixture(flags);
		await assert.rejects(run, /Unconfirmed/);
		assert.equal(writes.filter((w) => w.pathname === "/v1/betaAppReviewSubmissions").length, flags.stale ? 1 : 0);
	}
});

test("Apple quota error is sanitized and retry reuses all confirmed changes", async () => {
	const { run, state, writes } = fixture({
		problem: { code: "ENTITY_ERROR", detail: "PRIVATE maximum reached in 24 hours" },
	});
	await assert.rejects(run, (error) => {
		assert.match(error.message, /HTTP 422 ENTITY_ERROR.*24 小时.*6 个.*已达送审上限/);
		assert.doesNotMatch(error.message, /PRIVATE/);
		return true;
	});
	state.problem = null;
	writes.length = 0;
	await run();
	assert.deepEqual(
		writes.map((w) => w.pathname),
		["/v1/betaAppReviewSubmissions"],
	);
});

test("only stable promotion calls the review job after Latest with exact SHA and upload receipt", () => {
	const load = (name) => readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), "utf8");
	const promote = load("promote-stable");
	const ios = load("ios-release");
	assert.match(promote, /--latest\s+[\s\S]*ios:\s+needs: promote/);
	assert.match(promote, /expected_commit: \$\{\{ needs.promote.outputs.sha \}\}\s+stable_testflight: true/);
	assert.match(
		promote,
		/needs: \[promote, ios\][\s\S]*needs.ios.result == 'skipped' && needs.promote.outputs.uploaded == 'true'/,
	);
	assert.match(promote, /releases\/latest[\s\S]*commits\/\$TAG[\s\S]*gh release download[\s\S]*testflight-review.mjs/);
	assert.match(ios, /TESTFLIGHT_INTERNAL: .*inputs.testflight_internal \|\| github.ref_type == 'tag'/);
	assert.match(ios, /ref: .*inputs.stable_testflight && inputs.expected_commit \|\| github.sha/);
	assert.doesNotMatch(ios.split("  workflow_dispatch:")[1].split("  release:")[0], /stable_testflight/);
	assert.doesNotMatch(load("release") + ios, /testflight-review.mjs/);
});

test("omitted relationship is verified by exact group membership and incomplete reads cannot assign", async () => {
	const existing = fixture({ omitted: true, assigned: true, notify: true, review: "APPROVED" });
	await existing.run();
	assert.deepEqual(existing.writes, []);
	const incomplete = fixture({ omitted: true, partial: true });
	await assert.rejects(incomplete.run, /Incomplete build group/);
	assert.deepEqual(incomplete.writes, []);
});
