import assert from "node:assert/strict";
import test from "node:test";
import { qrTarget } from "./qr-target.ts";

const base = "https://self.example";
test("accepts existing contact and invite QR formats on configured service", () => {
	for (const [input, target] of [
		["@c_1a2b3c4d5e6f7890abcdef0123456789", "@c_1a2b3c4d5e6f7890abcdef0123456789"],
		["c_1a2b3c4d5e6f7890abcdef0123456789", "@c_1a2b3c4d5e6f7890abcdef0123456789"],
		["13800138000", "13800138000"],
		["https://self.example/@c_1a2b3c4d5e6f7890abcdef0123456789", "@c_1a2b3c4d5e6f7890abcdef0123456789"],
		["/i/a_123", "/i/a_123"],
	])
		assert.equal(qrTarget(input, base), target);
});
test("rejects foreign origins, credentials, fragments and malformed card references", () => {
	for (const input of [
		"@hello123",
		"/@hello123",
		"/@@c_1a2b3c4d5e6f7890abcdef0123456789",
		"https://evil.example/@c_1a2b3c4d5e6f7890abcdef0123456789",
		"https://self.example.evil/@c_1a2b3c4d5e6f7890abcdef0123456789",
		"https://user@self.example/@c_1a2b3c4d5e6f7890abcdef0123456789",
		"https://self.example/@c_1a2b3c4d5e6f7890abcdef0123456789#x",
		"@ab__cd",
		"//evil.example/@c_1a2b3c4d5e6f7890abcdef0123456789",
	])
		assert.equal(qrTarget(input, base), null, input);
});

test("allows contact and invite URLs across official domains only", () => {
	const legacy = "https://yonder.zethai.cn";
	const canonical = "https://yonderbot.net";
	assert.equal(
		qrTarget(`${canonical}/@c_1a2b3c4d5e6f7890abcdef0123456789`, legacy),
		"@c_1a2b3c4d5e6f7890abcdef0123456789",
	);
	assert.equal(qrTarget(`${legacy}/i/a_123`, canonical), "/i/a_123");
	assert.equal(qrTarget(`${canonical}/@c_1a2b3c4d5e6f7890abcdef0123456789`, base), null);
	assert.equal(qrTarget("https://yonderbot.net.evil.example/@c_1a2b3c4d5e6f7890abcdef0123456789", legacy), null);
});
