// Only promote-stable invokes this, after verifying Latest, the tag SHA and the upload receipt.
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { appStoreConnectApi, findAppId, StatusError, tokenFromEnvironment } from "./testflight-outer.mjs";

const bundleId = "net.yonderbot.app";
const groupName = "公测";
const locale = "zh-Hans";
const whatsNew = "请测试聊天截图中的日程识别与修改，使用示例内容，避免上传个人信息。";
const accepted = ["WAITING_FOR_REVIEW", "IN_REVIEW", "APPROVED"];
const externalAccepted = ["WAITING_FOR_BETA_REVIEW", "IN_BETA_REVIEW", "BETA_APPROVED", "IN_BETA_TESTING"];
const requireState = (condition, message) => {
	if (!condition) throw new StatusError(message);
};
const idOf = (resource) => {
	requireState(
		typeof resource?.id === "string" && /^[a-zA-Z0-9-]+$/.test(resource.id),
		"Missing or invalid resource ID",
	);
	return resource.id;
};
const buildRelationship = (id) => ({ build: { data: { type: "builds", id } } });
const write = (api, label, method, path, data) => api(label, path, false, { method, data });

export function verifyReceipt(receipt, tag, sha) {
	requireState(
		/^v0\.\d+\.\d{8}$/.test(tag) &&
			/^[0-9a-f]{40}$/.test(sha) &&
			receipt?.bundleId === bundleId &&
			receipt.sha === sha &&
			receipt.version === tag.slice(1) &&
			receipt.buildNumber === `${tag.slice(-8)}.1`,
		"Stable TestFlight receipt does not match the promoted tag, SHA, app and build",
	);
	return receipt;
}

async function publicGroup(api, appId) {
	const { data, links } = await api(
		"Read public group",
		`/v1/betaGroups?filter[app]=${appId}&filter[name]=${encodeURIComponent(groupName)}&filter[isInternalGroup]=false` +
			"&fields[betaGroups]=name,isInternalGroup,publicLinkEnabled,publicLinkLimitEnabled,publicLinkLimit&limit=2",
	);
	const group = data?.[0]?.attributes;
	requireState(
		!links?.next &&
			data?.length === 1 &&
			group?.name === groupName &&
			group.isInternalGroup === false &&
			group.publicLinkEnabled === true &&
			group.publicLinkLimitEnabled === true &&
			group.publicLinkLimit === 100,
		"Expected one existing 公测 group with its public link enabled and capped at 100. No settings changed.",
	);
	return idOf(data[0]);
}

async function exactBuild(api, appId, { version, buildNumber }, groupId) {
	const { data, included, links } = await api(
		"Read promoted iOS build",
		`/v1/builds?filter[app]=${appId}&filter[version]=${buildNumber}&filter[preReleaseVersion.platform]=IOS` +
			"&include=preReleaseVersion,betaGroups&fields[preReleaseVersions]=version,platform&fields[betaGroups]=isInternalGroup&limit=2",
	);
	requireState(!links?.next && Array.isArray(data) && data.length <= 1, "Ambiguous iOS build");
	if (!data.length) return null;
	const build = data[0];
	const a = build.attributes;
	requireState(a?.version === buildNumber, "Unexpected iOS build number");
	if (a.processingState === "PROCESSING") return null;
	requireState(a.processingState === "VALID" && a.expired === false, "Build invalid, expired or processing failed");
	requireState(a.buildAudienceType === "APP_STORE_ELIGIBLE", "Only APP_STORE_ELIGIBLE builds can enter public testing");
	requireState(typeof a.usesNonExemptEncryption === "boolean", "Missing export compliance answer");
	const trainId = idOf(build.relationships?.preReleaseVersion?.data);
	const train = included?.find((item) => item.type === "preReleaseVersions" && item.id === trainId)?.attributes;
	requireState(train?.platform === "IOS" && train.version === version, "Unexpected iOS marketing version");
	const id = idOf(build);
	const groups = build.relationships.betaGroups;
	if (
		Array.isArray(groups?.data) &&
		!groups.links?.next &&
		(groups.meta?.paging?.total ?? groups.data.length) === groups.data.length
	) {
		return { id, assigned: groups.data.some((group) => idOf(group) === groupId) };
	}
	// ASC sometimes omits relationship data. Do not infer non-membership from a partial response.
	const page = await api(
		"Read public group builds",
		`/v1/betaGroups/${groupId}/builds?fields[builds]=version&limit=200`,
	);
	const assigned = page.data.some((entry) => idOf(entry) === id);
	requireState(assigned || !page.links?.next, "Incomplete build group membership");
	return { id, assigned };
}

async function status(api, id) {
	const detail = (await api("Read beta detail", `/v1/builds/${id}/buildBetaDetail`)).data;
	const external = detail?.attributes?.externalBuildState;
	requireState(
		[...externalAccepted, "READY_FOR_BETA_SUBMISSION", "PROCESSING"].includes(external),
		"External testing blocked or unknown. Check rejection, processing and export compliance.",
	);
	const submission = await api("Read Beta App Review", `/v1/builds/${id}/betaAppReviewSubmission`, true);
	const review = submission.data == null ? "NONE" : submission.data.attributes?.betaReviewState;
	requireState(
		review === "NONE" || accepted.includes(review),
		"Beta App Review rejected or unrecognized; resolve before retry",
	);
	return {
		detailId: idOf(detail),
		notify: detail.attributes.autoNotifyEnabled,
		external,
		review,
		submitted: accepted.includes(review) || externalAccepted.includes(external),
	};
}

async function testNotes(api, id, update) {
	const { data, links } = await api(
		"Read What to Test",
		`/v1/builds/${id}/betaBuildLocalizations?fields[betaBuildLocalizations]=locale,whatsNew&limit=200`,
	);
	const entries = data.filter((entry) => entry.attributes.locale === locale);
	requireState(entries.length <= 1 && !links?.next, "Ambiguous What to Test localization");
	const entry = entries[0];
	if (entry?.attributes.whatsNew === whatsNew) return true;
	if (!update) return false;
	const type = "betaBuildLocalizations";
	if (entry) {
		await write(api, "Update What to Test", "PATCH", `/v1/${type}/${idOf(entry)}`, {
			type,
			id: entry.id,
			attributes: { whatsNew },
		});
	} else {
		await write(api, "Create What to Test", "POST", `/v1/${type}`, {
			type,
			attributes: { locale, whatsNew },
			relationships: buildRelationship(id),
		});
	}
	return false;
}

async function submit(api, id) {
	const type = "betaAppReviewSubmissions";
	try {
		await write(api, "Submit Beta App Review", "POST", `/v1/${type}`, { type, relationships: buildRelationship(id) });
	} catch (error) {
		if (!(error instanceof StatusError)) throw error;
		const limit = "Apple 每 24 小时最多送审 6 个 TestFlight 构建。";
		const hint = error.reviewLimit
			? "已达送审上限，待额度恢复后重跑审核任务。"
			: "请核对审核资料、合规和额度后重跑审核任务。";
		throw new StatusError(`${error.message}. ${limit}${hint}`);
	}
}

export async function reviewStable(api, receipt, tag, sha, wait = sleep) {
	const target = verifyReceipt(receipt, tag, sha);
	const appId = await findAppId(api, bundleId);
	const groupId = await publicGroup(api, appId);
	let build;
	for (let attempt = 0; attempt < 60; attempt++) {
		build = await exactBuild(api, appId, target, groupId);
		if (build) break;
		await wait(30_000);
	}
	requireState(build, "Timed out waiting for exact iOS build. Retry this job without re-uploading.");
	const { id } = build;
	let initial = await status(api, id);
	for (let attempt = 0; initial.external === "PROCESSING" && attempt < 12; attempt++) {
		await wait(10_000);
		initial = await status(api, id);
	}
	requireState(initial.external !== "PROCESSING", "External processing timed out");
	if (!initial.submitted) await testNotes(api, id, true);
	if (initial.notify !== true) {
		await write(api, "Enable automatic tester notification", "PATCH", `/v1/buildBetaDetails/${initial.detailId}`, {
			type: "buildBetaDetails",
			id: initial.detailId,
			attributes: { autoNotifyEnabled: true },
		});
	}
	if (!build.assigned) {
		await write(api, "Assign public group", "POST", `/v1/builds/${id}/relationships/betaGroups`, [
			{ type: "betaGroups", id: groupId },
		]);
	}
	// Group assignment can itself advance the build. Never POST twice, even if reads lag.
	let sent = initial.submitted;
	for (let attempt = 0; attempt < 18; attempt++) {
		if (attempt) await wait(10_000);
		const current = await exactBuild(api, appId, target, groupId);
		requireState(current?.id === id, "Build identity changed during review");
		const state = await status(api, id);
		if (state.submitted) sent = true;
		if (!current.assigned || state.notify !== true) continue;
		requireState((await publicGroup(api, appId)) === groupId, "Public group changed during review");
		if (state.submitted) {
			return {
				version: target.version,
				buildNumber: target.buildNumber,
				sha,
				group: groupName,
				limit: 100,
				assigned: true,
				autoNotify: true,
				review: state.review,
				external: state.external,
			};
		}
		if (!sent && state.external === "READY_FOR_BETA_SUBMISSION" && (await testNotes(api, id, false))) {
			await submit(api, id);
			sent = true;
		}
	}
	throw new StatusError("Unconfirmed group, notification, What to Test or review state. Retry without re-uploading.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		const { KEY_BASE64, TAG, EXPECTED_COMMIT } = process.env;
		const key = Buffer.from(KEY_BASE64, "base64");
		const api = appStoreConnectApi(() => tokenFromEnvironment(process.env, key));
		const receipt = JSON.parse(readFileSync(process.argv[2], "utf8"));
		console.log(JSON.stringify(await reviewStable(api, receipt, TAG, EXPECTED_COMMIT)));
	} catch (error) {
		console.error(error instanceof StatusError ? error.message : "TestFlight review failed before verification");
		process.exitCode = 1;
	}
}
