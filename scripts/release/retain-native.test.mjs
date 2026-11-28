import assert from "node:assert/strict";
import { test } from "node:test";
import { parseObjectPage, retentionPlan } from "./retain-native.mjs";

const version = (revision) => `0.3.261128${revision}`;
const android = (revision) => `android/yonder-${version(revision)}.apk`;
const mac = (revision) => `desktop/${version(revision)}/Yonder.app.tar.gz`;
const dmg = (revision) => `desktop/${version(revision)}/Yonder_${version(revision)}_aarch64.dmg`;
const windows = (revision) => `desktop/${version(revision)}/Yonder_${version(revision)}_x64-setup.exe`;
const beta = (revision) => [
	`beta/android/${version(revision)}/latest.json`,
	`beta/desktop/${version(revision)}/darwin.json`,
	`beta/desktop/${version(revision)}/windows.json`,
];
const live = (revision) => ({ android: version(revision), mac: version(revision), windows: version(revision) });

test("retains channel history and live references while retiring only known, superseded objects", () => {
	const keys = ["09", "10", "11", "12", "17", "18", "19", "20", "21", "22"].flatMap((rev) => [
		android(rev),
		mac(rev),
		dmg(rev),
		windows(rev),
	]);
	for (const rev of ["17", "18", "19", "20"]) keys.push(...beta(rev));
	keys.push(beta("21")[0], beta("22")[0]);
	keys.push("android/yonder-android.apk", "desktop/darwin.json", `desktop/${version("10")}/manual.txt`);
	const input = {
		objects: new Map(keys.map((key) => [key, 100])),
		publishedStable: ["09", "11", "12", "20"].map(version),
		stableLive: live("20"),
		betaLive: { ...live("20"), android: version("21") },
		webLive: [version("20"), version("18")],
	};
	const plan = retentionPlan(input);
	assert.deepEqual(plan.stable, ["20", "12", "11"].map(version));
	assert.deepEqual(plan.beta, ["20", "19"].map(version));
	assert.deepEqual(
		new Set(plan.obsolete),
		new Set([...["09", "10", "17"].flatMap((rev) => [android(rev), mac(rev), dmg(rev), windows(rev)]), ...beta("17")]),
	);
	assert.throws(() => retentionPlan({ ...input, objects: new Map([...input.objects, [dmg("11"), 0]]) }), /正式版/);
	assert.throws(
		() => retentionPlan({ ...input, objects: new Map([...input.objects, [android("21"), 0]]) }),
		/线上更新/,
	);
});

test("retains the OSS pagination cursor without treating it as an object", () => {
	const page = parseObjectPage(
		Buffer.from(`
		<ListBucketResult xmlns="http://doc.oss-cn-hangzhou.aliyuncs.com">
		<IsTruncated>true</IsTruncated><EncodingType>url</EncodingType>
		<NextMarker>release%2Fa%26b%2B</NextMarker>
		<Contents><Key>release%2Fa%26b%2B</Key><Size>12</Size></Contents>
		</ListBucketResult>`),
	);
	assert.deepEqual(page, { objects: [["release/a&b+", 12]], next: "release/a&b+" });
	assert.throws(() => parseObjectPage(Buffer.from("<Error><Code>AccessDenied</Code></Error>")), /对象清单/);
});
