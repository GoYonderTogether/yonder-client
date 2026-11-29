import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
	APK_OBJECT,
	androidVersionCode,
	assertNewerManifest,
	buildManifest,
	LATEST_OBJECT,
	parseApkMetadata,
	publicUrl,
	readNotes,
	sha256,
	uploadAndroidRelease,
	versionedApkPath,
} from "./android.mjs";

const APK = Buffer.from("PK\u0003\u0004 fake apk bytes for tests");

test("versionCode = YYMMDDNN，和现有 26103020 同量纲", () => {
	assert.equal(androidVersionCode("0.3.26103020"), 26103020);
	assert.equal(androidVersionCode("0.3.26110205"), 26110205);
	assert.equal(androidVersionCode("0.4.27010101"), 27010101);
	// 同日序号递增
	assert.ok(androidVersionCode("0.3.26110206") > androidVersionCode("0.3.26110205"));
	// 次日递增
	assert.ok(androidVersionCode("0.3.26110301") > androidVersionCode("0.3.26110299"));
	// versionCode 不含 minor：同一天跨 minor 且当天序号相同时两者相等，由发布时的
	// assertNewerManifest 拦下，不会悄悄覆盖（见下一组用例）
	assert.equal(androidVersionCode("0.4.26110301"), androidVersionCode("0.3.26110301"));
});

test("versionCode 对非法版本报错，不用默认值", () => {
	assert.throws(() => androidVersionCode("0.3.0"), /0\.<minor>\.<YYMMDDNN>/);
	assert.throws(() => androidVersionCode("0.3.26110205-beta.1"), /0\.<minor>\.<YYMMDDNN>/);
	assert.throws(() => androidVersionCode("v0.3.26110205"), /0\.<minor>\.<YYMMDDNN>/);
});

test("对象键与公开地址", () => {
	assert.equal(versionedApkPath("0.3.26110205"), "android/yonder-0.3.26110205.apk");
	assert.equal(APK_OBJECT, "android/yonder-android.apk");
	assert.equal(LATEST_OBJECT, "android/latest.json");
	assert.equal(publicUrl(versionedApkPath("0.3.26110205")), "https://dl.zethai.cn/android/yonder-0.3.26110205.apk");
	assert.equal(publicUrl(LATEST_OBJECT), "https://dl.zethai.cn/android/latest.json");
});

test("latest.json 带齐 version、versionCode、url、sha256、size", () => {
	const manifest = buildManifest({
		version: "0.3.26110205",
		versionCode: 26110205,
		minSupportedVersion: "0.3.26110201",
		apk: APK,
		notes: "修好了登录",
		publishedAt: "2026-11-02T00:00:00.000Z",
	});
	assert.deepEqual(manifest, {
		version: "0.3.26110205",
		versionCode: 26110205,
		minSupportedVersion: "0.3.26110201",
		url: "https://dl.zethai.cn/android/yonder-0.3.26110205.apk",
		sha256: createHash("sha256").update(APK).digest("hex"),
		size: APK.length,
		notes: "修好了登录",
		publishedAt: "2026-11-02T00:00:00.000Z",
	});
	assert.equal(manifest.sha256, sha256(APK));
	// notes 与 publishedAt 可选；缺省时不写占位文本
	const bare = buildManifest({ version: "0.3.26110205", versionCode: 26110205, apk: APK });
	assert.equal("notes" in bare, false);
	assert.equal("publishedAt" in bare, false);
	assert.equal(bare.minSupportedVersion, null);
});

test("APK versionCode 来自 aapt，必须与发布版本一致", () => {
	assert.deepEqual(
		parseApkMetadata("package: name='net.yonderbot.app' versionCode='26110205' versionName='0.3.26110205'"),
		{
			versionCode: 26110205,
			versionName: "0.3.26110205",
		},
	);
	assert.throws(() => parseApkMetadata("package: name='net.yonderbot.app'"), /无法从 APK/);
	assert.throws(() => buildManifest({ version: "0.3.26110205", versionCode: 7, apk: APK }), /APK versionCode/);
	assert.throws(
		() =>
			buildManifest({ version: "0.3.26110205", versionCode: 26110205, apk: APK, minSupportedVersion: "0.3.26110301" }),
		/minSupportedVersion/,
	);
});

test("新清单的 versionCode 必须严格大于线上清单", () => {
	assert.doesNotThrow(() => assertNewerManifest({ versionCode: 26110205 }, null));
	assert.doesNotThrow(() => assertNewerManifest({ versionCode: 26110205 }, { versionCode: 26110204 }));
	assert.throws(() => assertNewerManifest({ versionCode: 26110205 }, { versionCode: 26110205 }), /不高于线上/);
	assert.throws(() => assertNewerManifest({ versionCode: 26110204 }, { versionCode: 26110205 }), /不高于线上/);
	assert.throws(() => assertNewerManifest({ versionCode: 26110205 }, { versionCode: "x" }), /不是数字/);
});

test("rebuild 只放行同一 versionCode，仍然拒绝降级", () => {
	const rebuild = { rebuild: true };
	assert.doesNotThrow(() => assertNewerManifest({ versionCode: 26110205 }, { versionCode: 26110205 }, rebuild));
	assert.throws(() => assertNewerManifest({ versionCode: 26110204 }, { versionCode: 26110205 }, rebuild), /不高于线上/);
	// 默认（正式发版）行为不受影响。
	assert.throws(() => assertNewerManifest({ versionCode: 26110205 }, { versionCode: 26110205 }), /不高于线上/);
});

test("readNotes 不把空文件当说明", (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yonder-android-notes-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const file = path.join(dir, "notes.md");
	fs.writeFileSync(file, "  \n");
	assert.equal(readNotes(file), undefined);
	fs.writeFileSync(file, "修好了登录\n");
	assert.equal(readNotes(file), "修好了登录");
	assert.equal(readNotes(undefined), undefined);
});

test("dry-run 只打印清单，不发任何请求", async (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yonder-android-dry-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const apkPath = path.join(dir, "yonder-android.apk");
	fs.writeFileSync(apkPath, APK);
	const printed = [];
	const result = await uploadAndroidRelease({
		version: "0.3.26110205",
		versionCode: 26110205,
		apkPath,
		credentials: null,
		dryRun: true,
		log: (line) => printed.push(line),
	});
	assert.equal(result.uploaded, false);
	assert.equal(result.manifest.versionCode, 26110205);
	assert.equal(result.manifest.sha256, sha256(APK));
	assert.match(printed.join("\n"), /android\/latest\.json/);
});

test("上传顺序：先比对线上清单，再版本化 APK → 固定名 APK → latest.json", async (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yonder-android-upload-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const apkPath = path.join(dir, "yonder-android.apk");
	fs.writeFileSync(apkPath, APK);
	const calls = [];
	const transport = {
		async getObject({ key }) {
			calls.push(`GET ${key}`);
			return null;
		},
		async putObject({ key, body, contentType, copyFrom }) {
			if (copyFrom) {
				assert.equal(body, undefined);
				calls.push(`COPY ${copyFrom} ${key}`);
				return;
			}
			calls.push(`PUT ${key} ${contentType} ${body.length}`);
		},
		async getPublicReleaseObject(key) {
			calls.push(`PUBLIC ${key}`);
			return APK;
		},
	};
	const result = await uploadAndroidRelease({
		version: "0.3.26110205",
		versionCode: 26110205,
		apkPath,
		notes: "说明",
		credentials: { accessKeyId: "id", accessKeySecret: "secret" },
		endpoint: "https://oss.example",
		bucket: "b",
		now: new Date("2026-11-02T00:00:00Z"),
		log: () => {},
		transport,
	});
	assert.equal(result.uploaded, true);
	assert.equal(calls.length, 6);
	assert.equal(calls[0], `GET ${LATEST_OBJECT}`);
	assert.match(calls[1], /^PUT android\/yonder-0\.3\.26110205\.apk application\/vnd\.android\.package-archive /);
	assert.equal(calls[2], "PUBLIC android/yonder-0.3.26110205.apk");
	assert.equal(calls[3], "COPY android/yonder-0.3.26110205.apk android/yonder-android.apk");
	assert.equal(calls[4], "PUBLIC android/yonder-android.apk");
	assert.equal(
		calls[5],
		`PUT android/latest.json application/json; charset=utf-8 ${Buffer.byteLength(`${JSON.stringify(result.manifest, null, 2)}\n`)}`,
	);
});

test("测试 APK 只推进测试清单，保留正式清单和下载地址", async (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yonder-android-beta-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const apkPath = path.join(dir, "yonder-android.apk");
	fs.writeFileSync(apkPath, APK);
	const writes = [];
	const version = "0.3.26110205";
	await uploadAndroidRelease({
		version,
		versionCode: 26110205,
		apkPath,
		beta: true,
		log: () => {},
		transport: {
			getObject: async () => null,
			getPublicReleaseObject: async () => APK,
			putObject: async ({ key }) => writes.push(key),
		},
	});
	assert.deepEqual(writes, [
		`android/yonder-${version}.apk`,
		`beta/android/${version}/latest.json`,
		"beta/android/latest.json",
	]);
});

test("正式暂存只写入不可覆盖的版本化 APK 和候选清单，支持校验后重试", async (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yonder-android-stage-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const apkPath = path.join(dir, "yonder-android.apk");
	fs.writeFileSync(apkPath, APK);
	const version = "0.3.26110205";
	const versionedKey = versionedApkPath(version);
	const candidateKey = `beta/android/${version}/latest.json`;
	const objects = new Map();
	const writes = [];
	let publicApk = Buffer.alloc(APK.length);
	const options = {
		version,
		versionCode: 26110205,
		apkPath,
		stageOnly: true,
		log: () => {},
		transport: {
			getObject: async ({ key }) => objects.get(key) ?? null,
			getPublicReleaseObject: async (key) => {
				assert.equal(key, versionedKey);
				return publicApk;
			},
			putObject: async ({ key, body, ossHeaders }) => {
				assert.equal(ossHeaders["x-oss-forbid-overwrite"], "true");
				assert.equal(objects.has(key), false);
				objects.set(key, body);
				writes.push(key);
			},
		},
	};
	await assert.rejects(uploadAndroidRelease(options), /公开下载与待发布 APK 不一致/);
	assert.deepEqual(writes, [versionedKey]);
	objects.set(versionedKey, Buffer.alloc(APK.length));
	await assert.rejects(uploadAndroidRelease(options), /已存在不同摘要的 APK/);
	assert.deepEqual(writes, [versionedKey]);
	objects.set(versionedKey, APK);
	publicApk = APK;
	await uploadAndroidRelease(options);
	await uploadAndroidRelease(options);
	assert.deepEqual(writes, [versionedKey, candidateKey]);
	assert.equal(JSON.parse(objects.get(candidateKey)).sha256, sha256(APK));
});

test("补传拒绝覆盖同版异摘要，公开下载不匹配时不更新清单", async (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yonder-android-reuse-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const apkPath = path.join(dir, "yonder-android.apk");
	fs.writeFileSync(apkPath, APK);
	const writes = [];
	const current = { versionCode: 26110205, sha256: "different" };
	const options = {
		version: "0.3.26110205",
		versionCode: 26110205,
		apkPath,
		reuse: true,
		transport: {
			getObject: async () => Buffer.from(JSON.stringify(current)),
			putObject: async ({ key }) => writes.push(key),
			getPublicReleaseObject: async () => Buffer.alloc(APK.length),
		},
	};
	await assert.rejects(uploadAndroidRelease(options), /不高于线上/);
	assert.deepEqual(writes, []);
	current.sha256 = sha256(APK);
	await assert.rejects(uploadAndroidRelease(options), /公开下载与待发布 APK 不一致/);
	assert.deepEqual(writes, ["android/yonder-0.3.26110205.apk"]);
	writes.length = 0;
	options.transport.getPublicReleaseObject = async (key) => (key === APK_OBJECT ? Buffer.alloc(APK.length) : APK);
	await assert.rejects(uploadAndroidRelease(options), /android\/yonder-android.apk 公开下载与待发布 APK 不一致/);
	assert.deepEqual(writes, ["android/yonder-0.3.26110205.apk", APK_OBJECT]);
});

test("线上清单更新时拒绝覆盖，且不发任何写请求", async (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yonder-android-stale-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const apkPath = path.join(dir, "yonder-android.apk");
	fs.writeFileSync(apkPath, APK);
	const writes = [];
	await assert.rejects(
		uploadAndroidRelease({
			version: "0.3.26110205",
			versionCode: 26110205,
			apkPath,
			credentials: { accessKeyId: "id", accessKeySecret: "secret" },
			log: () => {},
			transport: {
				async getObject() {
					return Buffer.from(JSON.stringify({ version: "0.3.26110301", versionCode: 26110301 }));
				},
				async putObject({ key }) {
					writes.push(key);
				},
			},
		}),
		/不高于线上/,
	);
	assert.deepEqual(writes, []);
});

test("线上 latest.json 不是合法 JSON 时拒绝覆盖", async (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yonder-android-corrupt-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const apkPath = path.join(dir, "yonder-android.apk");
	fs.writeFileSync(apkPath, APK);
	await assert.rejects(
		uploadAndroidRelease({
			version: "0.3.26110205",
			versionCode: 26110205,
			apkPath,
			credentials: { accessKeyId: "id", accessKeySecret: "secret" },
			log: () => {},
			transport: {
				async getObject() {
					return Buffer.from("<html>error</html>");
				},
				async putObject() {
					throw new Error("不应写入");
				},
			},
		}),
		/不是合法 JSON/,
	);
});
