import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { BUCKET, PUBLIC_BASE_URL, REGION_ENDPOINT, readCredentials, signedHeaders } from "./oss.mjs";

// Reference request from the OSS V4 guide, signed with its placeholder secret.
const example = {
	bucket: "examplebucket",
	credentials: { accessKeyId: "id", accessKeySecret: "yourAccessKeySecret" },
	date: new Date("2025-04-11T06:41:24Z"),
};
const exampleCredential = "OSS4-HMAC-SHA256 Credential=id/20250411/cn-hangzhou/oss/aliyun_v4_request";

test("PUT signs the OSS V4 reference request", () => {
	const headers = signedHeaders({
		...example,
		method: "PUT",
		key: "exampleobject",
		contentType: "text/plain",
		ossHeaders: {
			"Content-Disposition": "attachment",
			"Content-Length": 3,
			"Content-MD5": "ICy5YqxZB1uWSwcVLSNLcA==",
		},
	});
	assert.equal(headers["x-oss-date"], "20250411T064124Z");
	assert.equal(headers["x-oss-content-sha256"], "UNSIGNED-PAYLOAD");
	assert.equal(
		headers.Authorization,
		`${exampleCredential},AdditionalHeaders=content-disposition;content-length,Signature=d3694c2dfc5371ee6acd35e88c4871ac95a7ba01d3a2f476768fe61218590097`,
	);
});

test("V4 signs bucket listing parameters and the bare multipart initiation parameter", () => {
	const listing = signedHeaders({
		...example,
		method: "GET",
		key: "",
		query: "max-keys=1000&marker=desktop%2Fwith+space%2B%21&encoding-type=url",
	});
	const multipart = signedHeaders({ ...example, method: "POST", key: "desktop/with space+!", query: "?uploads" });
	assert.equal(
		listing.Authorization,
		`${exampleCredential},Signature=77c0590ca58b1074409d70640540fe16f6d77c47cfba88984df3c53362a67757`,
	);
	assert.equal(
		multipart.Authorization,
		`${exampleCredential},Signature=b63576769870164a151905982a3f8ecef8f2983f40040dee348427e0c87a0b8c`,
	);
});

test("凭据缺失时报错，不用空串或默认值继续", () => {
	assert.deepEqual(
		readCredentials({ ALIBABA_CLOUD_ACCESS_KEY_ID: " id ", ALIBABA_CLOUD_ACCESS_KEY_SECRET: " secret " }),
		{ accessKeyId: "id", accessKeySecret: "secret" },
	);
	assert.throws(() => readCredentials({}), /ALIBABA_CLOUD_ACCESS_KEY_ID/);
	assert.throws(() => readCredentials({ ALIBABA_CLOUD_ACCESS_KEY_ID: "id" }), /ALIBABA_CLOUD_ACCESS_KEY_SECRET/);
	assert.throws(
		() => readCredentials({ ALIBABA_CLOUD_ACCESS_KEY_ID: " ", ALIBABA_CLOUD_ACCESS_KEY_SECRET: "s" }),
		/缺少/,
	);
});

test("上传和公开下载使用不同域名", () => {
	assert.equal(
		REGION_ENDPOINT,
		process.env.YONDER_RELEASE_OSS_ENDPOINT || `https://${BUCKET}.oss-cn-hangzhou.aliyuncs.com`,
	);
	assert.equal(PUBLIC_BASE_URL, "https://dl.zethai.cn");
});

test("sendWithRetry retries timeouts and 5xx, not 4xx", async () => {
	const { sendWithRetry } = await import("./oss.mjs");
	const request = { method: "PUT", url: "https://example/x", headers: {} };
	const timeout = Object.assign(new Error("PUT https://example/x 超时"), { retryable: true });

	let attempts = 0;
	const logs = [];
	const ok = await sendWithRetry(request, {
		log: (line) => logs.push(line),
		send: async () => {
			attempts += 1;
			if (attempts < 3) throw timeout;
			return { status: 200, headers: {}, body: Buffer.alloc(0) };
		},
	});
	assert.equal(ok.status, 200);
	assert.equal(attempts, 3);
	assert.equal(logs.length, 2);

	let calls = 0;
	const afterRetry = await sendWithRetry(request, {
		log: () => {},
		send: async () => {
			calls += 1;
			return { status: calls < 3 ? 503 : 200, headers: {}, body: Buffer.alloc(0) };
		},
	});
	assert.equal(afterRetry.status, 200);
	assert.equal(calls, 3);
	const giveUp = await sendWithRetry(request, {
		log: () => {},
		send: async () => ({ status: 503, headers: {}, body: Buffer.alloc(0) }),
	});
	assert.equal(giveUp.status, 503);

	let denied = 0;
	const forbidden = Object.assign(new Error("PUT 失败：HTTP 403"), { status: 403 });
	await assert.rejects(
		sendWithRetry(request, {
			log: () => {},
			send: async () => {
				denied += 1;
				throw forbidden;
			},
		}),
		/403/,
	);
	assert.equal(denied, 1);
});

test("PUT signs every retry again so an old request cannot expire", async () => {
	const { putObject } = await import("./oss.mjs");
	const requests = [];
	let now = Date.parse("2026-11-15T00:00:00Z");
	const RealDate = Date;
	class TestDate extends RealDate {
		constructor(...args) {
			super(...(args.length ? args : [now]));
		}
	}
	globalThis.Date = TestDate;
	try {
		await putObject({
			key: "android/test.apk",
			body: Buffer.from("apk"),
			credentials: { accessKeyId: "id", accessKeySecret: "secret" },
			sendImpl: async (request) => {
				requests.push(request);
				if (requests.length < 3) throw Object.assign(new Error("timeout"), { retryable: true });
				return { status: 200, headers: {}, body: Buffer.alloc(0) };
			},
			sleepImpl: async () => {
				now += 60_000;
			},
		});
	} finally {
		globalThis.Date = RealDate;
	}
	assert.equal(requests.length, 3);
	assert.deepEqual(
		requests.map((request) => request.headers["x-oss-date"]),
		["20261115T000000Z", "20261115T000100Z", "20261115T000200Z"],
	);
	assert.equal(requests[0].headers.Authorization !== requests[1].headers.Authorization, true);
	for (const request of requests) {
		assert.ok(request.body.equals(Buffer.from("apk")));
		assert.equal(request.headers["Content-MD5"], createHash("md5").update(request.body).digest("base64"));
	}
});

test("OSS copies the verified versioned APK within the bucket without an upload body", async () => {
	const { putObject } = await import("./oss.mjs");
	await putObject({
		key: "android/yonder-android.apk",
		copyFrom: "android/yonder-0.3.26111801.apk",
		credentials: { accessKeyId: "id", accessKeySecret: "test" },
		sendImpl: async ({ method, headers, body }) => {
			assert.equal(method, "PUT");
			assert.equal(body, undefined);
			assert.equal(headers["Content-Length"], 0);
			assert.equal(headers["x-oss-copy-source"], `/${BUCKET}/android/yonder-0.3.26111801.apk`);
			assert.match(headers.Authorization, /^OSS4-HMAC-SHA256 Credential=id\//);
			return { status: 200, body: Buffer.from("<CopyObjectResult></CopyObjectResult>") };
		},
	});
});

test("APK multipart retries only the interrupted part and completes in order", async () => {
	const { putObject } = await import("./oss.mjs");
	const size = 2 * 1024 * 1024;
	const calls = [];
	await putObject({
		key: "android/test.apk",
		body: Buffer.alloc(size + 7, 42),
		multipart: true,
		ossHeaders: { "x-oss-forbid-overwrite": "true" },
		credentials: { accessKeyId: "id", accessKeySecret: "test" },
		sleepImpl: async () => {},
		sendImpl: async (request) => {
			const query = new URL(request.url).search;
			assert.equal(request.headers["x-oss-forbid-overwrite"], query.startsWith("?partNumber=") ? undefined : "true");
			calls.push([request.method, query]);
			if (query === "?uploads") {
				return { status: 200, body: Buffer.from("<UploadId>test-id</UploadId>") };
			}
			assert.equal(request.headers["Content-Length"], request.body.length);
			if (request.method === "PUT") {
				assert.equal(request.body.length, query.startsWith("?partNumber=1") ? size : 7);
				if (calls.length === 3) throw Object.assign(new Error("timeout"), { retryable: true });
				return { status: 200, headers: { etag: `"${"a".repeat(32)}"` } };
			}
			assert.ok(request.body.toString().indexOf("<PartNumber>1") < request.body.toString().indexOf("<PartNumber>2"));
			return { status: 200, body: Buffer.from("<CompleteMultipartUploadResult>") };
		},
	});
	assert.deepEqual(calls, [
		["POST", "?uploads"],
		["PUT", "?partNumber=1&uploadId=test-id"],
		["PUT", "?partNumber=2&uploadId=test-id"],
		["PUT", "?partNumber=2&uploadId=test-id"],
		["POST", "?uploadId=test-id"],
	]);
});

test("an HTTP error stops the upload without an unhandled EPIPE", async () => {
	const https = await import("node:https");
	const { putObject } = await import("./oss.mjs");
	const certificate = process.env.YONDER_TEST_TLS_CERTIFICATE;
	const privateKey = process.env.YONDER_TEST_TLS_PRIVATE_KEY;
	if (!certificate || !privateKey) return;
	const server = https.createServer({ cert: certificate, key: privateKey }, (_request, response) => {
		response.writeHead(403, { "content-type": "text/plain" });
		response.end("denied");
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
	try {
		const address = server.address();
		await assert.rejects(
			putObject({
				key: "android/test.apk",
				body: Buffer.alloc(2_000_000),
				credentials: { accessKeyId: "id", accessKeySecret: "secret" },
				endpoint: `https://127.0.0.1:${address.port}`,
			}),
			/HTTP 403/,
		);
	} finally {
		delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
		await new Promise((resolve) => server.close(resolve));
	}
});
