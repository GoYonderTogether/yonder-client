import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("native recording allows signed clip PUT and playback fetch only on the designated OSS host", () => {
	const config = JSON.parse(
		readFileSync(new URL("../../apps/desktop/src-tauri/tauri.conf.json", import.meta.url), "utf8"),
	);
	for (const policy of [config.app.security.csp, config.app.security.devCsp]) {
		const connect = policy.match(/connect-src ([^;]+)/)[1].split(" ");
		assert.deepEqual(
			connect.filter((source) => source.includes("aliyuncs.com")),
			["https://yonder-timeline-media-v2.oss-cn-wuhan-lr.aliyuncs.com"],
		);
		assert.ok(!connect.includes("*") && !connect.includes("https:"));
	}
});
