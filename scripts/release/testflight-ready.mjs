// Check internal TestFlight availability after Apple processes the upload.

import { setTimeout as sleep } from "node:timers/promises";
import { appStoreConnectApi, findAppId, isExactBuildNumber, tokenFromEnvironment } from "./testflight-outer.mjs";

const { BUNDLE_ID, BUILD_NUMBER, INTERNAL_GROUP_NAME, TESTFLIGHT_INTERNAL, MARKETING_VERSION } = process.env;
if (!isExactBuildNumber(BUILD_NUMBER)) throw new Error("Expected an exact CFBundleVersion");
const api = appStoreConnectApi(() => tokenFromEnvironment(process.env));
const appId = await findAppId(api, BUNDLE_ID);
const internalOnly = TESTFLIGHT_INTERNAL === "true";

// Apple allows POST/DELETE on the betaGroups relationship, but only the builds include can read it.
const findBuild = async () => {
	const list = await api(
		"Read internal iOS build",
		`/v1/builds?filter[app]=${appId}&filter[version]=${BUILD_NUMBER}&limit=2&filter[preReleaseVersion.platform]=IOS` +
			`&include=betaGroups${internalOnly ? ",preReleaseVersion" : ""}`,
	);
	if (
		list.links?.next ||
		(list.data?.length &&
			(list.data.length !== 1 || !list.data[0].id || list.data[0].attributes?.version !== BUILD_NUMBER))
	) {
		throw new Error(`App Store Connect did not return exactly one iOS build with CFBundleVersion ${BUILD_NUMBER}`);
	}
	const item = list.data?.[0];
	if (internalOnly && item?.attributes.processingState === "VALID") {
		const train = list.included?.find(
			(entry) => entry.type === "preReleaseVersions" && entry.id === item.relationships?.preReleaseVersion?.data?.id,
		)?.attributes;
		if (
			item.attributes.buildAudienceType !== "INTERNAL_ONLY" ||
			item.attributes.expired !== false ||
			!MARKETING_VERSION ||
			train?.version !== MARKETING_VERSION ||
			train.platform !== "IOS" ||
			list.included.some((group) => group.type === "betaGroups" && group.attributes.isInternalGroup !== true)
		) {
			throw new Error("Expected unexpired INTERNAL_ONLY iOS build for the exact version without external groups");
		}
	}
	return list;
};
const internalGroups = (list) =>
	(list.included ?? []).filter((group) => group.type === "betaGroups" && group.attributes.isInternalGroup);

let build;
let attachedGroups;
for (let attempt = 0; attempt < 60; attempt++) {
	const list = await findBuild();
	build = list.data?.[0];
	const state = build?.attributes?.processingState;
	if (state && !["PROCESSING", "VALID", "FAILED", "INVALID"].includes(state))
		throw new Error("Unknown processing state");
	if (state === "VALID") {
		attachedGroups = internalGroups(list);
		break;
	}
	if (state === "FAILED" || state === "INVALID") {
		throw new Error(`Apple rejected build ${BUILD_NUMBER}: ${state}`);
	}
	await sleep(30_000);
}
if (build?.attributes?.processingState !== "VALID") {
	throw new Error(`build ${BUILD_NUMBER} never finished processing`);
}
if (build.attributes.expired) throw new Error(`build ${BUILD_NUMBER} is expired`);
if (build.attributes.usesNonExemptEncryption == null) {
	throw new Error(`build ${BUILD_NUMBER} is missing an export compliance answer`);
}

let group = INTERNAL_GROUP_NAME ? undefined : attachedGroups[0];
if (!group) {
	const target = INTERNAL_GROUP_NAME
		? `&filter[name]=${encodeURIComponent(INTERNAL_GROUP_NAME)}&filter[isInternalGroup]=true`
		: "";
	const groups = await api("Read internal group", `/v1/betaGroups?filter[app]=${appId}&limit=200${target}`);
	const internal = groups.data.filter(
		(item) =>
			item.attributes.isInternalGroup === true &&
			(!INTERNAL_GROUP_NAME || item.attributes.name === INTERNAL_GROUP_NAME),
	);
	if (INTERNAL_GROUP_NAME && (internal.length !== 1 || groups.links?.next)) {
		throw new Error(`expected one exact internal TestFlight group`);
	}
	if (internal.length !== 1) {
		throw new Error(`app has ${internal.length} internal TestFlight groups; expected exactly one to assign the build`);
	}
	group = internal[0];
}

let attached = group.attributes.hasAccessToAllBuilds === true || attachedGroups.some((item) => item.id === group.id);
if (!attached) {
	await api("Assign internal group", `/v1/builds/${encodeURIComponent(build.id)}/relationships/betaGroups`, false, {
		method: "POST",
		data: [{ type: "betaGroups", id: group.id }],
	});
	console.log(`assigned build ${BUILD_NUMBER} to internal group`);
}
let state;
for (let attempt = 0; attempt < 20; attempt++) {
	if (!attached) {
		const latest = await findBuild();
		attached = latest.data?.[0]?.id === build.id && internalGroups(latest).some((item) => item.id === group.id);
	}
	const detail = await api("Read internal state", `/v1/builds/${encodeURIComponent(build.id)}/buildBetaDetail`);
	state = detail.data.attributes.internalBuildState;
	if (state === "IN_BETA_TESTING" && attached) break;
	if (!["PROCESSING", "READY_FOR_BETA_TESTING", "IN_BETA_TESTING"].includes(state)) {
		throw new Error(
			`build ${BUILD_NUMBER} cannot start internal testing: ${state === "IN_EXPORT_COMPLIANCE_REVIEW" ? state : "blocked"}`,
		);
	}
	await sleep(9_000);
}
if (state !== "IN_BETA_TESTING" || !attached) {
	throw new Error(`build ${BUILD_NUMBER} is unavailable to the internal group (state=${state}, attached=${attached})`);
}
console.log(`build ${BUILD_NUMBER} is testable in the internal group (internal=${state})`);
