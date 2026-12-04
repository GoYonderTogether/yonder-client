import assert from "node:assert/strict";
import test from "node:test";
import { getPublicReleaseObject } from "./oss.mjs";

const key = "desktop/0.3.26120401/Yonder.app.tar.gz";
const missing = { status: 404, body: Buffer.from("<Error><Code>NoSuchKey</Code></Error>") };

test("published OSS objects can appear after replication", async () => {
	const artifact = Buffer.from("signed payload");
	const waits = [];
	let calls = 0;
	const bytes = await getPublicReleaseObject(key, {
		sendImpl: async ({ method, url }) => {
			assert.equal(method, "GET");
			assert.equal(url, `https://dl.zethai.cn/${key}`);
			return ++calls < 4 ? missing : { status: 200, body: artifact };
		},
		sleepImpl: async (ms) => waits.push(ms),
		log: () => {},
	});
	assert.deepEqual(bytes, artifact);
	assert.deepEqual(waits, [2_000, 8_000, 20_000]);
});

test("replication wait is bounded and other 4xx responses fail immediately", async () => {
	for (const [response, expectedCalls] of [
		[missing, 4],
		[{ status: 404, body: Buffer.from("<Code>NoSuchBucket</Code>") }, 1],
		[{ status: 403, body: Buffer.from("<Code>AccessDenied</Code>") }, 1],
	]) {
		let calls = 0;
		await assert.rejects(
			getPublicReleaseObject(key, {
				sendImpl: async () => {
					calls += 1;
					return response;
				},
				sleepImpl: async () => {},
				log: () => {},
			}),
			new RegExp(`HTTP ${response.status}`),
		);
		assert.equal(calls, expectedCalls);
	}
});
