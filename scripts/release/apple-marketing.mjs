import { fileURLToPath } from "node:url";
import { appStoreConnectApi, findAppId, StatusError, tokenFromEnvironment } from "./testflight-outer.mjs";

const target = "https://yonderbot.net";
const beta = "betaAppLocalizations";
const store = "appStoreVersionLocalizations";

function failure(error) {
	// Even ASC error codes may carry data. Keep only the HTTP status.
	return error instanceof StatusError ? (error.message.match(/HTTP [45]\d\d\b/)?.[0] ?? "failed") : "failed";
}

function safeLocale(locale) {
	return /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-[A-Z]{2}|-\d{3})?$/.test(locale) ? locale : "unknown";
}

function validId(id) {
	return typeof id === "string" && id.length > 0 && id !== "." && id !== "..";
}

async function versionPath(api, app) {
	const { data, links } = await api(
		"Version",
		`${app}/appStoreVersions?filter[platform]=IOS&filter[appVersionState]=PREPARE_FOR_SUBMISSION` +
			"&fields[appStoreVersions]=platform,appVersionState&limit=2",
	);
	const version = data?.[0];
	if (
		links?.next ||
		data?.length !== 1 ||
		version?.type !== "appStoreVersions" ||
		!validId(version.id) ||
		version.attributes?.platform !== "IOS" ||
		version.attributes.appVersionState !== "PREPARE_FOR_SUBMISSION"
	) {
		return null;
	}
	return `/v1/appStoreVersions/${encodeURIComponent(version.id)}`;
}

async function localizations(api, parent, type) {
	const path = `${parent}/${type}?fields[${type}]=locale,marketingUrl&limit=200`;
	const rows = new Map();
	const cursors = new Set();
	let page = path;
	while (page) {
		const { data, links } = await api("Read", page);
		if (!Array.isArray(data)) throw new Error("Invalid localization list");
		for (const row of data) {
			const { id, attributes } = row;
			if (
				row.type !== type ||
				!validId(id) ||
				rows.has(id) ||
				typeof attributes?.locale !== "string" ||
				!attributes.locale
			) {
				throw new Error("Invalid localization");
			}
			rows.set(id, attributes);
		}
		if (!links?.next) break;
		// Keep the original parent and fields even when following pagination.
		const cursor = new URL(links.next).searchParams.get("cursor");
		if (!cursor || cursors.has(cursor)) throw new Error("Invalid pagination");
		cursors.add(cursor);
		page = `${path}&cursor=${encodeURIComponent(cursor)}`;
	}
	return rows;
}

async function sync(api, app, type, apply, log) {
	const parent = type === beta ? app : await versionPath(api, app);
	if (!parent) {
		log("no unique IOS PREPARE_FOR_SUBMISSION version");
		return false;
	}
	const before = await localizations(api, parent, type);
	let ok = before.size > 0;
	if (!ok) log("no localizations");
	const patched = new Set();
	for (const [id, { locale, marketingUrl }] of before) {
		const status = marketingUrl === target ? "match" : marketingUrl ? "different" : "missing";
		log(`check ${safeLocale(locale)} ${status}`);
		if (!apply || marketingUrl === target) continue;
		try {
			await api("Update", `/v1/${type}/${encodeURIComponent(id)}`, false, {
				method: "PATCH",
				data: { type, id, attributes: { marketingUrl: target } },
			});
			patched.add(id);
		} catch (error) {
			log(`patch ${safeLocale(locale)} ${failure(error)}`);
			ok = false;
		}
	}
	if (!apply) return ok;

	const after = await localizations(api, parent, type);
	for (const [id, { locale }] of before) {
		const row = after.get(id);
		const match = row?.locale === locale && row.marketingUrl === target;
		log(`verify ${safeLocale(locale)} ${match ? (patched.has(id) ? "updated" : "match") : "unverified"}`);
		if (!match) ok = false;
	}
	if (after.size !== before.size) {
		log("localizations changed");
		return false;
	}
	return ok;
}

export async function appleMarketing(api, mode = "dryrun", log = console.log) {
	if (!["dryrun", "apply"].includes(mode)) throw new Error("Invalid mode");
	const appId = await findAppId(api, "net.yonderbot.app");
	if (!validId(appId)) throw new Error("Invalid app");
	const app = `/v1/apps/${appId}`;
	let ok = true;
	for (const type of [beta, store]) {
		const report = (status) => log(`${type === beta ? "TestFlight" : "App Store"} ${status}`);
		try {
			if (!(await sync(api, app, type, mode === "apply", report))) ok = false;
		} catch (error) {
			report(failure(error));
			ok = false;
		}
	}
	return ok;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		const { GITHUB_REF, GITHUB_EVENT_NAME, KEY_BASE64, KEY_ID, ISSUER_ID, MODE } = process.env;
		if (
			GITHUB_REF !== "refs/heads/main" ||
			GITHUB_EVENT_NAME !== "workflow_dispatch" ||
			!KEY_BASE64 ||
			!KEY_ID ||
			!ISSUER_ID
		) {
			throw new Error("Invalid workflow environment");
		}
		const key = Buffer.from(KEY_BASE64, "base64");
		const api = appStoreConnectApi(() => tokenFromEnvironment({ KEY_ID, ISSUER_ID }, key));
		if (!(await appleMarketing(api, MODE || "dryrun"))) process.exitCode = 1;
	} catch (error) {
		console.error(`Apple marketing ${failure(error)}`);
		process.exitCode = 1;
	}
}
