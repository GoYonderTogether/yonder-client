import type { ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { expect, test } from "vitest";
import { summarize } from "./coverage.tsx";
import { sourceDevices } from "./source-devices.ts";

const at = "2025-03-01T08:00:00Z";

function device(id: string, platform: DeviceSummary["platform"], name = "家用设备"): DeviceSummary {
	return { id, platform, name, status: "online", appVersion: "1", lastSeenAt: at, current: false };
}

function grant(
	deviceId: string,
	connectorId: ConnectorInstance["connectorId"],
	status: ConnectorInstance["status"] = "online",
): ConnectorInstance {
	return {
		id: `${deviceId}-${connectorId}`,
		deviceId,
		connectorId,
		status,
		name: "/private/folder",
		deviceName: "旧设备名",
		scope: "device",
		revision: 1,
		currentDevice: false,
		createdAt: at,
		capabilities: { fileTools: connectorId === "computer-control", terminal: false, desktop: false, browser: false },
	};
}

test("only active native devices with readable material survive, including an offline folder grant", () => {
	const devices = [
		device("ios", "ios"),
		device("mac", "macos"),
		device("win", "windows"),
		device("linux", "linux"),
		device("phone", "android"),
		device("empty", "macos"),
		device("login", "ios"),
	];
	const grants = [
		grant("ios", "apple-photos"),
		grant("ios", "apple-music"),
		grant("ios", "apple-alarms"),
		grant("ios", "apple-reminders-write"),
		grant("mac", "apple-contacts"),
		grant("mac", "apple-contacts-write"),
		grant("mac", "apple-voice-memos"),
		grant("linux", "computer-control"),
		grant("phone", "android-clock"),
		grant("phone", "android-usage"),
		grant("empty", "apple-notes-write"),
		grant("empty", "custom:unknown"),
		grant("expired", "apple-photos"),
		grant("win", "computer-control"),
		{ ...grant("win", "local-files", "offline"), scope: "folder" as const },
	];
	const rows = sourceDevices(devices, grants);
	expect(rows.map((row) => [row.id, row.sources, row.online, row.count])).toEqual([
		["mac", ["通讯录", "语音备忘录"], true, 0],
		["ios", ["相册"], true, 0],
		["win", ["文件"], false, 0],
	]);
	expect(JSON.stringify(rows)).not.toContain("/private/");
});

test("attribution stays with the installation, including undated contributions after grants disappear", () => {
	const stats = summarize({
		months: [
			{ month: "2025-03", deviceId: "one", kind: "doc", count: 2 },
			{ month: "2021-02", deviceId: "one", kind: "photo", count: 1 },
			{ month: "2021-07", deviceId: null, kind: "audio", count: 4 },
		],
		undated: [
			{ deviceId: "one", kind: "screenshot", count: 2 },
			{ deviceId: "three", kind: "doc", count: 1 },
		],
		photoMonths: [],
		calendarMonths: [],
	});
	const rows = sourceDevices(
		[device("one", "macos"), device("two", "macos"), device("three", "macos")],
		[grant("one", "computer-control"), grant("two", "apple-photos"), { ...grant("two", "apple-photos"), id: "other" }],
		stats,
	);
	expect(rows.map((row) => [row.name, row.count, row.years, row.sources, row.online])).toEqual([
		["家用设备", 5, [2021, 2025], [], false],
		["家用设备", 1, [], [], false],
		["家用设备", 0, [], ["相册"], true],
	]);
});

test("rejects simulated, browser and mismatched grants and never renders a path from a name", () => {
	const invalid = [
		device("web", "web"),
		device("mini", "miniprogram"),
		device("ios", "ios", "iPhone Simulator"),
		device("android", "android", "sdk_gphone64_arm64"),
		device("pc", "windows", "e2e workstation"),
		device("sim", "ios", "测试机"),
	];
	const stats = summarize({
		months: [],
		photoMonths: [],
		calendarMonths: [],
		undated: invalid.slice(0, 2).map(({ id }) => ({ deviceId: id, kind: "photo", count: 1 })),
	});
	expect(
		sourceDevices(
			invalid,
			[
				grant("ios", "apple-photos"),
				grant("android", "android-files"),
				grant("pc", "local-files"),
				grant("sim", "apple-photos"),
			],
			stats,
		),
	).toEqual([]);
	const actual = { ...device("real", "android", "我的手机"), remark: "/private/folder", status: "offline" as const };
	expect(
		sourceDevices(
			[actual, device("wrong", "windows")],
			[grant("real", "android-files"), grant("wrong", "apple-photos")],
		),
	).toEqual([
		{ id: "real", name: "我的手机", platform: "android", count: 0, sources: ["文件"], years: [], online: false },
	]);
});

test("rank by contributions then distinct ready and granted sources, independent of login order", () => {
	const historical = { ...device("saved", "macos"), remark: "Test Mac" };
	const devices = [device("a", "macos"), device("b", "macos"), device("c", "macos"), historical, device("d", "macos")];
	const grants = [
		grant("a", "apple-photos"),
		{ ...grant("a", "apple-photos"), id: "duplicate" },
		grant("b", "apple-notes"),
		grant("b", "apple-photos", "offline"),
		grant("c", "apple-notes"),
		grant("c", "apple-photos"),
		grant("d", "apple-photos"),
	];
	const stats = summarize({
		months: [],
		undated: [{ kind: "audio", deviceId: "saved", count: 8 }],
		photoMonths: [],
		calendarMonths: [],
	});
	for (const input of [devices, [...devices].reverse()]) {
		const rows = sourceDevices(input, grants, stats);
		expect(rows.map((row) => row.id)).toEqual(["saved", "c", "b", "a", "d"]);
		expect(rows[0]).toMatchObject({ name: "Test Mac", count: 8, online: false, sources: [] });
	}
});
