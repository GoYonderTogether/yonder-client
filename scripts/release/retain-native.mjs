import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { LATEST_OBJECT, versionedApkPath } from "./android.mjs";
import { getObject, PUBLIC_BASE_URL, REGION_ENDPOINT, readCredentials, sendWithRetry, signedHeaders } from "./oss.mjs";
import { compareVersions, parseVersion } from "./version.mjs";

const targets = {
	mac: { manifest: "desktop/darwin.json", platform: "darwin-aarch64" },
	windows: { manifest: "desktop/windows.json", platform: "windows-x86_64" },
	android: { manifest: LATEST_OBJECT },
};

function packageKeys(version) {
	const desktop = `desktop/${version}`;
	return {
		mac: [`${desktop}/Yonder.app.tar.gz`, `${desktop}/Yonder_${version}_aarch64.dmg`],
		windows: [`${desktop}/Yonder_${version}_x64-setup.exe`],
		android: [versionedApkPath(version)],
	};
}

function snapshotKey(target, version) {
	const [directory, file] = targets[target].manifest.split("/");
	return `beta/${directory}/${version}/${file}`;
}

function keyVersion(key) {
	return /^(?:beta\/)?(?:desktop\/|android\/(?:yonder-)?)(0\.\d+\.\d{8})[/.]/.exec(key)?.[1];
}

function newest(versions, count) {
	return [...new Set(versions)].sort((a, b) => compareVersions(b, a)).slice(0, count);
}

export function retentionPlan({ objects, publishedStable, stableLive, betaLive, webLive }) {
	const allTargets = Object.keys(targets);
	const variants = [...new Set([...objects.keys()].map(keyVersion).filter(Boolean))];
	const hasPackages = (target, version) => packageKeys(version)[target].every((key) => objects.get(key) > 0);
	const stable = newest(publishedStable, 3);
	if (!stable.length || stable.some((version) => !allTargets.every((target) => hasPackages(target, version)))) {
		throw new Error("正式版留存所需的安装包不齐，暂停 OSS 清理");
	}
	const beta = newest(
		variants.filter((version) =>
			allTargets.every(
				(target) =>
					compareVersions(version, betaLive[target]) <= 0 &&
					objects.get(snapshotKey(target, version)) > 0 &&
					hasPackages(target, version),
			),
		),
		2,
	);
	if (beta.length < 2) throw new Error("可核对的测试版不足两个，暂停 OSS 清理");
	for (const target of allTargets) {
		if (!hasPackages(target, stableLive[target]) || !hasPackages(target, betaLive[target])) {
			throw new Error(`${target} 的线上更新仍缺安装包，暂停 OSS 清理`);
		}
	}
	const keep = new Set([...stable, ...beta, ...Object.values(stableLive), ...Object.values(betaLive), ...webLive]);
	const obsolete = [];
	for (const version of variants) {
		if (keep.has(version)) continue;
		const packages = packageKeys(version);
		for (const target of allTargets) {
			// Each platform publisher rejects older versions. A newer build may still be publishing.
			if (compareVersions(version, betaLive[target]) >= 0) continue;
			obsolete.push(...[...packages[target], snapshotKey(target, version)].filter((key) => objects.has(key)));
		}
	}
	return { stable, beta, keep: [...keep], obsolete };
}

export function parseObjectPage(body) {
	const xml = body.toString("utf8");
	const truncated = /<IsTruncated>(true|false)<\/IsTruncated>/.exec(xml)?.[1];
	if (!/<ListBucketResult[\s>]/.test(xml) || !truncated || !xml.includes("<EncodingType>url</EncodingType>")) {
		throw new Error("OSS 未返回有效的对象清单");
	}
	const objects = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(([, entry]) => {
		const key = /<Key>([^<]+)<\/Key>/.exec(entry)?.[1];
		const size = /<Size>(\d+)<\/Size>/.exec(entry)?.[1];
		if (!key || !size) throw new Error("OSS 对象清单缺少名称或大小");
		return [decodeURIComponent(key), Number(size)];
	});
	const marker = /<NextMarker>([^<]+)<\/NextMarker>/.exec(xml)?.[1];
	return { objects, next: truncated === "true" ? (marker ? decodeURIComponent(marker) : objects.at(-1)?.[0]) : null };
}

async function listObjects(credentials) {
	const objects = new Map();
	let marker = "";
	do {
		const query = new URLSearchParams({ "encoding-type": "url", "max-keys": "1000", ...(marker ? { marker } : {}) });
		const response = await sendWithRetry(() => ({
			method: "GET",
			url: `${REGION_ENDPOINT}/?${query}`,
			headers: signedHeaders({ method: "GET", key: "", query: query.toString(), credentials }),
		}));
		if (response.status !== 200) throw new Error(`列出 OSS 对象失败：HTTP ${response.status}`);
		const page = parseObjectPage(response.body);
		if (page.next === undefined || (page.next !== null && page.next === marker)) {
			throw new Error("OSS 对象清单分页没有推进");
		}
		for (const [key, size] of page.objects) objects.set(key, size);
		marker = page.next;
	} while (marker !== null);
	return objects;
}

function githubStableReleases() {
	const source = execFileSync(
		"gh",
		[
			"api",
			"--paginate",
			"repos/GoYonderTogether/yonder-client/releases?per_page=100",
			"--jq",
			".[] | select(.draft == false and .prerelease == false) | {tag: .tag_name, assets: [.assets[] | select(.size > 0) | .name]}",
		],
		{ encoding: "utf8", timeout: 60_000 },
	);
	return source
		.trim()
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			const { tag, assets } = JSON.parse(line);
			const version = tag.startsWith("v") && tag.slice(1);
			return version &&
				parseVersion(version) &&
				[`Yonder_${version}_aarch64.dmg`, `Yonder_${version}_x64-setup.exe`, "yonder-android.apk"].every((asset) =>
					assets.includes(asset),
				)
				? version
				: null;
		})
		.filter(Boolean);
}

async function liveVersions(prefix, credentials) {
	return Object.fromEntries(
		await Promise.all(
			Object.entries(targets).map(async ([target, { manifest, platform }]) => {
				const key = `${prefix}${manifest}`;
				const body = await getObject({ key, credentials });
				const publication = JSON.parse(body?.toString("utf8") ?? "null");
				const version = publication?.version;
				const url = platform ? publication?.platforms?.[platform]?.url : publication?.url;
				if (!version || !parseVersion(version) || url !== `${PUBLIC_BASE_URL}/${packageKeys(version)[target][0]}`) {
					throw new Error(`无法核对线上更新清单 ${key}，暂停 OSS 清理`);
				}
				return [target, version];
			}),
		),
	);
}

async function webVersion(path) {
	const response = await fetch(`https://yonderbot.net${path}`, {
		headers: { "Cache-Control": "no-cache" },
		signal: AbortSignal.timeout(12_000),
	});
	if (!response.ok) throw new Error(`无法核对线上 Web 版 ${path}：HTTP ${response.status}`);
	const { version } = await response.json();
	if (!version || !parseVersion(version)) throw new Error(`无法核对线上 Web 版 ${path}`);
	return version;
}

async function deleteObject(key, credentials) {
	const response = await sendWithRetry(() => ({
		method: "DELETE",
		url: `${REGION_ENDPOINT}/${key}`,
		headers: signedHeaders({ method: "DELETE", key, credentials }),
	}));
	if (response.status !== 204) throw new Error(`删除 ${key} 失败：HTTP ${response.status}`);
}

async function main(args) {
	if (args.length && (args.length !== 1 || args[0] !== "--apply")) throw new Error("只支持 --apply，默认仅预览");
	const credentials = readCredentials();
	const [stableLive, betaLive, webLive] = await Promise.all([
		liveVersions("", credentials),
		liveVersions("beta/", credentials),
		Promise.all([webVersion("/version.json"), webVersion("/beta/version.json")]),
	]);
	const objects = await listObjects(credentials);
	const { obsolete, ...summary } = retentionPlan({
		objects,
		stableLive,
		betaLive,
		webLive,
		publishedStable: githubStableReleases(),
	});
	console.log(
		JSON.stringify({
			...summary,
			objects: obsolete.length,
			bytes: obsolete.reduce((sum, key) => sum + objects.get(key), 0),
			apply: args.length > 0,
		}),
	);
	if (!args.length) return;
	for (const key of obsolete) await deleteObject(key, credentials);
	console.log(`OSS 已确认删除 ${obsolete.length} 个旧发布对象`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	await main(process.argv.slice(2));
}
