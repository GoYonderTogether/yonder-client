import { expect, test } from "vitest";
import {
	APPLE_LOCATION_OPERATIONS,
	APPLE_LOCATION_SETTING,
	APPLE_LOCATION_TOOLS_VERSION,
	appleLocationTarget,
	validateAppleLocationResult,
} from "./apple-location.ts";

const phone = { deviceId: "phone", platform: "ios" };
const mac = { deviceId: "mac", platform: "macos" };
const fix = {
	kind: "apple_location_current",
	deviceId: phone.deviceId,
	latitude: 0,
	longitude: -180,
	horizontalAccuracyMeters: 900,
	acquiredAtMs: 1_800_000_000_000,
	approximate: true,
};

test("requesting foreground location needs an explicit iOS destination even for a single phone", () => {
	const setting = APPLE_LOCATION_SETTING["connector-apple-location"];
	expect(APPLE_LOCATION_OPERATIONS[setting.connectorId]).toEqual([fix.kind]);
	expect(APPLE_LOCATION_TOOLS_VERSION).toBe(14);
	expect(appleLocationTarget(phone.deviceId, [mac, phone])).toBe(true);
	expect(appleLocationTarget(phone.deviceId, [mac])).toBe(false);
	expect(appleLocationTarget(mac.deviceId, [mac, phone])).toBe(false);
	for (const id of ["", undefined, "other"]) expect(appleLocationTarget(id, [phone])).toBe(false);
});

test("a fix belongs to the requested device, keeps reduced precision and cannot carry a history", () => {
	expect(validateAppleLocationResult(fix, phone.deviceId)).toBe(true);
	expect(validateAppleLocationResult({ ...fix, address: "Example Road" }, phone.deviceId)).toBe(true);
	expect(validateAppleLocationResult(fix, mac.deviceId)).toBe(false);
	for (const change of [
		{ latitude: 91 },
		{ longitude: -181 },
		{ latitude: Number.NaN },
		{ horizontalAccuracyMeters: -1 },
		{ horizontalAccuracyMeters: Number.POSITIVE_INFINITY },
		{ approximate: undefined },
		{ approximate: "false" },
		{ acquiredAtMs: 0 },
		{ acquiredAtMs: 0.5 },
		{ kind: "android_location_current" },
		{ visits: [] },
		{ address: "" },
		{ address: null },
		{ address: "Road\nTown" },
		{ address: "a".repeat(241) },
		{ address: "Road", visits: [] },
	])
		expect(validateAppleLocationResult({ ...fix, ...change }, phone.deviceId)).toBe(false);
});
