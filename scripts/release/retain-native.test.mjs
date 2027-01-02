import assert from "node:assert/strict";
import { test } from "node:test";
import { parseObjectPage, retentionPlan } from "./retain-native.mjs";

const version = (revision) => `0.3.261128${revision}`;
const android = (revision) => `android/yonder-${version(revision)}.apk`;
const mac = (revision) => `desktop/${version(revision)}/Yonder.app.tar.gz`;
const dmg = (revision) => `desktop/${version(revision)}/Yonder_${version(revision)}_aarch64.dmg`;
const windows = (revision) => `desktop/${version(revision)}/Yonder_${version(revision)}_x64-setup.exe`;
const live = (revision) => ({ android: version(revision), mac: version(revision), windows: version(revision) });

test("retains stable release history and live references while retiring only known, superseded objects", () => {
	const keys = ["09", "10", "11", "12", "17", "18", "19", "20", "21"].flatMap((rev) => [
		android(rev),
		mac(rev),
		dmg(rev),
		windows(rev),
	]);
	keys.push("android/yonder-android.apk", "desktop/darwin.json", `desktop/${version("10")}/manual.txt`);
	const input = {
		objects: new Map(keys.map((key) => [key, 100])),
		publishedStable: ["09", "11", "12", "20"].map(version),
		stableLive: live("20"),
		webLive: [version("18")],
	};
	const plan = retentionPlan(input);
	assert.deepEqual(plan.stable, ["20", "12", "11"].map(version));
	assert.deepEqual(
		new Set(plan.obsolete),
		new Set(["09", "10", "17", "19"].flatMap((rev) => [android(rev), mac(rev), dmg(rev), windows(rev)])),
	);
	assert.throws(() => retentionPlan({ ...input, objects: new Map([...input.objects, [dmg("11"), 0]]) }), /正式版/);
	assert.throws(
		() => retentionPlan({ ...input, objects: new Map([...input.objects, [android("20"), 0]]) }),
		/正式版|线上更新/,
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
