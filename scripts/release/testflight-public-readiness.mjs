// Read-only. A receipt describes current availability, not an entitlement for an individual tester.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { appStoreConnectApi, findAppId, tokenFromEnvironment } from "./testflight-outer.mjs";
import { verifyReceipt } from "./testflight-review.mjs";

const bundle = "net.yonderbot.app";
const url = "https://testflight.apple.com/join/8C5Y9KHQ";
export class Inactive extends Error {}
function inactiveIf(condition) {
	if (condition) throw new Inactive();
}
const requireReady = (ok) => {
	if (!ok) throw new Error("TestFlight public availability not verified");
};
function unique(page, type) {
	requireReady(Array.isArray(page.data) && page.data.length === 1 && !page.links?.next);
	requireReady((page.meta?.paging?.total ?? 1) === 1);
	const resource = page.data[0];
	requireReady(resource.type === type && typeof resource.id === "string" && /^[a-zA-Z0-9-]{1,100}$/.test(resource.id));
	return resource;
}

async function verifyInvitation(request) {
	const response = await request(url, {
		redirect: "error",
		headers: { "Accept-Language": "en-US", "Cache-Control": "no-cache" },
		signal: AbortSignal.timeout(15000),
	});
	requireReady(response.status === 200 && response.url === url && !response.redirected);
	requireReady(/^text\/html(?:;|$)/i.test(response.headers.get("content-type")));
	const html = (await response.text()).replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
	const header = html.match(/<section class="section-header">([\s\S]*?)<\/section>/)?.[1];
	requireReady(header);
	inactiveIf(
		/\b(full|closed|unavailable|not accepting|isn.t accepting|no longer|cannot join|not available|not eligible)\b/i.test(
			header.replace(/<[^>]+>/g, " "),
		),
	);
	const statuses = [...header.matchAll(/<div class="beta-status">([\s\S]*?)<\/span>/g)];
	requireReady(statuses.length === 1);
	// The public invitation may still carry the previous App Store Connect name.
	requireReady(
		["小未", "Yonder"].some((name) =>
			statuses[0][1].endsWith(
				`<span>To join the ${name} beta, open the link on your iPhone, iPad, or Mac after you install TestFlight.`,
			),
		),
	);
	requireReady(
		header.includes(
			'<a class="button button-outline" href="itms-beta://testflight.apple.com/join/8C5Y9KHQ" target="_self">View in TestFlight</a>',
		),
	);
}

export async function publicReadiness(get, env, request = fetch, now = Date.now) {
	const { BUNDLE_ID, MARKETING_VERSION: version, BUILD_NUMBER: build } = env;
	requireReady(BUNDLE_ID === bundle && typeof version === "string" && /^0\.3\.\d{8}$/.test(version));
	const digits = version.slice(4);
	const day = `20${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4, 6)}`;
	requireReady(build === `${digits}.1` && new Date(day).toISOString().startsWith(day));
	const app = await findAppId(get, bundle);
	const group = unique(
		await get(
			"Public group",
			`/v1/betaGroups?filter[app]=${app}&filter[name]=${encodeURIComponent("公测")}&filter[isInternalGroup]=false` +
				"&fields[betaGroups]=name,isInternalGroup,publicLink,publicLinkEnabled,publicLinkLimitEnabled,publicLinkLimit&limit=2",
		),
		"betaGroups",
	);
	requireReady(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(group.id));
	const g = group.attributes;
	inactiveIf(g.publicLinkEnabled === false || (typeof g.publicLink === "string" && g.publicLink !== url));
	requireReady(
		g.name === "公测" && g.isInternalGroup === false && g.publicLinkEnabled === true && g.publicLink === url,
	);
	requireReady(
		g.publicLinkLimitEnabled === true &&
			Number.isInteger(g.publicLinkLimit) &&
			g.publicLinkLimit > 0 &&
			g.publicLinkLimit <= 10000,
	);

	const page = await get(
		"iOS build",
		`/v1/builds?filter[app]=${app}&filter[version]=${build}&filter[preReleaseVersion.platform]=IOS` +
			"&include=preReleaseVersion,betaGroups&fields[preReleaseVersions]=version,platform&fields[betaGroups]=name&limit=2",
	);
	const item = unique(page, "builds");
	const a = item.attributes;
	inactiveIf(a.expired === true || ["INVALID", "FAILED"].includes(a.processingState));
	requireReady(
		a.version === build &&
			a.processingState === "VALID" &&
			a.expired === false &&
			a.buildAudienceType === "APP_STORE_ELIGIBLE",
	);
	const train = item.relationships.preReleaseVersion.data;
	requireReady(train.type === "preReleaseVersions" && typeof train.id === "string" && train.id);
	const matches = page.included.filter((entry) => entry.type === train.type && entry.id === train.id);
	requireReady(
		matches.length === 1 && matches[0].attributes.platform === "IOS" && matches[0].attributes.version === version,
	);
	const membership = item.relationships.betaGroups;
	const assigned = membership?.data;
	if (Array.isArray(assigned)) {
		const found = assigned.some((entry) => entry.type === "betaGroups" && entry.id === group.id);
		inactiveIf(
			!found &&
				!membership.links?.next &&
				(membership.meta?.paging?.total ?? assigned.length) === assigned.length &&
				assigned.every((entry) => entry.type === "betaGroups" && entry.id),
		);
		requireReady(found);
	} else {
		const builds = await get("Group builds", `/v1/betaGroups/${group.id}/builds?fields[builds]=version&limit=200`);
		requireReady(
			builds.data.some(
				(entry) => entry.type === "builds" && entry.id === item.id && entry.attributes.version === build,
			),
		);
	}
	const detail = await get("External state", `/v1/builds/${item.id}/buildBetaDetail`);
	inactiveIf(
		[
			"EXPIRED",
			"BETA_REJECTED",
			"NOT_APPLICABLE",
			"READY_FOR_BETA_SUBMISSION",
			"WAITING_FOR_BETA_REVIEW",
			"IN_BETA_REVIEW",
		].includes(detail.data.attributes.externalBuildState),
	);
	requireReady(detail.data.attributes.externalBuildState === "IN_BETA_TESTING");
	await verifyInvitation(request);
	// Count the entire group, including direct invites, conservatively. Never fetch tester profiles.
	const counts = await get("Public capacity", `/v1/betaGroups/${group.id}/relationships/betaTesters?limit=1`);
	const total = counts.meta?.paging?.total;
	inactiveIf(Number.isSafeInteger(total) && total >= g.publicLinkLimit);
	requireReady(Number.isSafeInteger(total) && total >= 0 && total < g.publicLinkLimit);
	requireReady(
		Array.isArray(counts.data) && counts.data.length === Math.min(total, 1) && (total > 1 || !counts.links?.next),
	);
	const checked = now();
	requireReady(
		typeof a.expirationDate === "string" &&
			/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(a.expirationDate),
	);
	const expiration = Math.min(checked + 30 * 60 * 1000, Date.parse(a.expirationDate));
	inactiveIf(expiration <= checked);
	requireReady(expiration > checked);
	return {
		version,
		build,
		url,
		groupId: group.id,
		verifiedAt: new Date(checked).toISOString(),
		expiresAt: new Date(expiration).toISOString(),
	};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		if (process.argv[2]) {
			const receipt = verifyReceipt(
				JSON.parse(readFileSync(process.argv[2], "utf8")),
				process.env.TAG,
				process.env.EXPECTED_COMMIT,
			);
			requireReady(
				receipt.version === process.env.MARKETING_VERSION && receipt.buildNumber === process.env.BUILD_NUMBER,
			);
		}
		const key = process.env.KEY_BASE64 ? Buffer.from(process.env.KEY_BASE64, "base64") : undefined;
		const get = appStoreConnectApi(() => tokenFromEnvironment(process.env, key));
		console.log(JSON.stringify(await publicReadiness(get, process.env)));
	} catch (error) {
		console.error("TestFlight public availability not verified");
		process.exitCode = error instanceof Inactive ? 2 : 1;
	}
}
