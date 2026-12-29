import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const desktop = new URL("../../apps/desktop/src-tauri/", import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, desktop), "utf8"));

test("the main desktop window can capture changes and record the selected screen", () => {
	const capability = read("capabilities/desktop.json");
	assert.ok(read("tauri.conf.json").app.security.capabilities.includes(capability.identifier));
	assert.deepEqual(capability.windows, ["main"]);
	assert.ok(capability.platforms.includes("macOS"));
	for (const command of [
		"set-auto-capture",
		"auto-frame",
		"record-start",
		"record-stop",
		"record-read",
		"record-discard",
	]) {
		const permission = `meeting-recorder:allow-screen-${command}`;
		assert.ok(capability.permissions.includes(permission), permission);
	}
});
