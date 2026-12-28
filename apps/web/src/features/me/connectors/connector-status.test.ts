import type { ConnectorInstance, DeviceSummary, MailAccountStatus } from "@yonder/protocol";
import { expect, test } from "vitest";
import { combineStatuses, deviceStatus, mailStatus, needsFileRepair, snapshotUnavailable } from "./connector-status.ts";

const device: DeviceSummary = {
	id: "dev",
	name: "PC",
	platform: "macos",
	current: true,
	status: "online",
	appVersion: "1",
	lastSeenAt: "",
};
const grant: ConnectorInstance = {
	id: "files",
	connectorId: "local-files",
	scope: "device",
	deviceId: device.id,
	deviceName: "PC",
	name: "Files",
	currentDevice: true,
	status: "online",
	createdAt: "",
	revision: 1,
	capabilities: { fileTools: false, desktop: false, browser: false, terminal: false },
};
const write: ConnectorInstance = {
	...grant,
	id: "write",
	connectorId: "computer-control",
	capabilities: { ...grant.capabilities, fileTools: true, terminal: true },
};
const offline = { ...grant, status: "offline" as const };
const hostOff = { ...device, status: "offline" as const };
const mail = (status: MailAccountStatus) => ({ status, enabled: true });

test("empty snapshots and failed account queries never invite a duplicate sign-in", () => {
	expect(snapshotUnavailable({ items: [], snapshotUnavailable: true })).toBe(true);
	expect(snapshotUnavailable({ items: [], snapshotUnavailable: "true" })).toBe(false);
	for (const options of [{ snapshotUnavailable: true }, { error: true }]) {
		expect(mailStatus([], options)).toMatchObject({ kind: "unknown", connected: false, ready: false });
		expect(mailStatus([mail("connected")], options)).toMatchObject({ kind: "unknown", connected: true, ready: false });
	}
	expect(mailStatus([], { providerAvailable: false })).toMatchObject({
		kind: "issue",
		reason: "unavailable",
		connected: false,
	});
	expect(mailStatus([], { loading: true }).kind).toBe("loading");
	expect(mailStatus([]).kind).toBe("available");
});

test("one usable account connects its provider regardless of account order", () => {
	const accounts = [mail("connected"), mail("error"), mail("needs_reauth")];
	expect(mailStatus(accounts)).toEqual({ kind: "ready", connected: true, ready: true });
	expect(mailStatus(accounts.slice(1))).toEqual({ kind: "issue", reason: "reauth", connected: true, ready: false });
	expect(mailStatus(accounts)).toEqual(mailStatus(accounts.toReversed()));
	expect(mailStatus([{ ...mail("connected"), enabled: false }])).toMatchObject({ reason: "disabled", ready: false });
	expect(mailStatus([mail("verifying")])).toMatchObject({ kind: "loading", ready: false, connected: true });
	expect(mailStatus([mail("offline")])).toMatchObject({ kind: "offline", ready: false, connected: true });
});

test("device presence and grant readiness are independent", () => {
	expect(deviceStatus({ device, bound: [offline] })).toMatchObject({
		kind: "issue",
		reason: "fault",
		connected: true,
		ready: false,
	});
	expect(deviceStatus({ device: hostOff, bound: [offline] })).toMatchObject({
		kind: "offline",
		connected: true,
		ready: false,
	});
	expect(deviceStatus({ device: hostOff, bound: [grant] }).kind).toBe("unknown");
	expect(deviceStatus({ device, bound: [grant], snapshotUnavailable: true })).toMatchObject({
		kind: "unknown",
		connected: true,
		ready: false,
	});
	expect(deviceStatus({ device, bound: [], snapshotUnavailable: true }).kind).toBe("available");
});

test("a folder or different host cannot complete device-level write, and unrelated controls stay independent", () => {
	const bound = [write, { ...grant, deviceId: "other" }];
	expect(needsFileRepair(bound)).toBe(true);
	expect(deviceStatus({ device, bound, capability: "files" })).toMatchObject({ reason: "repair", ready: false });
	expect(deviceStatus({ device, bound: [...bound, { ...grant, scope: "folder" }], capability: "files" })).toMatchObject(
		{ reason: "repair", ready: true },
	);
	expect(deviceStatus({ device, bound, capability: "terminal" }).kind).toBe("ready");
	expect(deviceStatus({ device, bound, capability: "desktop" }).kind).toBe("available");
	expect(deviceStatus({ device, bound: [grant, write], capability: "files" }).kind).toBe("ready");
	expect(deviceStatus({ device, bound: [write], capability: "files", snapshotUnavailable: true })).toMatchObject({
		reason: "repair",
		ready: false,
	});
});

test("limited photo and partial Apple grants retain their scope", () => {
	const members = (["apple-notes", "apple-notes-write"] as const).map((id) => ({
		id,
		kind: "device" as const,
		platforms: [],
		name: id,
		description: "",
	}));
	expect(deviceStatus({ device, bound: [{ ...grant, connectorId: "apple-notes" }], members })).toMatchObject({
		reason: "partial",
		ready: true,
	});
	expect(
		deviceStatus({ device, bound: [{ ...grant, connectorId: "apple-photos", accessMode: "limited" }] }),
	).toMatchObject({ reason: "limited", ready: true });
});

test("a usable device is not masked by an offline peer, but a repair remains actionable", () => {
	const ready = deviceStatus({ device, bound: [grant] });
	const disconnected = deviceStatus({ device: hostOff, bound: [offline] });
	const repair = deviceStatus({ device, bound: [write], capability: "files" });
	expect(combineStatuses([]).kind).toBe("available");
	expect(combineStatuses([disconnected, ready])).toEqual(ready);
	expect(combineStatuses([ready, disconnected, repair])).toEqual(ready);
	expect(combineStatuses([repair, ready, disconnected])).toEqual(ready);
	expect(repair).toEqual({ kind: "issue", reason: "repair", ready: false, connected: true });
	expect(disconnected.reason).toBe("offline");
});

test("without a usable source the most actionable fault stays visible in either order", () => {
	const repair = deviceStatus({ device, bound: [write], capability: "files" });
	const fault = deviceStatus({ device, bound: [offline] });
	const lost = deviceStatus({ device: hostOff, bound: [offline] });
	const missing = deviceStatus({ device, bound: [grant], snapshotUnavailable: true });
	const statuses = [fault, lost, missing, repair];
	expect(combineStatuses(statuses)).toEqual(repair);
	expect(combineStatuses(statuses.toReversed())).toEqual(repair);
	expect(combineStatuses([fault, lost, missing])).toEqual(fault);
	expect(combineStatuses([lost])).toEqual(lost);
	expect(combineStatuses([missing])).toEqual(missing);
});
test("an available folder counts as a working path without hiding the device's broken write grant", () => {
	const local = deviceStatus({ device, bound: [write, { ...grant, scope: "folder" }], capability: "files" });
	expect(local).toEqual({ kind: "issue", reason: "repair", ready: true, connected: true });
	const peer = deviceStatus({ device, bound: [offline] });
	for (const list of [[local], [local, peer], [peer, local]])
		expect(combineStatuses(list)).toEqual({ kind: "ready", connected: true, ready: true });
	expect(local.reason).toBe("repair");
	expect(peer.reason).toBe("fault");
});
test("an authorized limited album works without changing what the device detail reports", () => {
	const album = deviceStatus({ device, bound: [{ ...grant, connectorId: "apple-photos", accessMode: "limited" }] });
	expect(combineStatuses([album])).toEqual({ kind: "ready", connected: true, ready: true });
	expect(album.reason).toBe("limited");
});

test.each([
	["ios", "apple-photos"],
	["android", "android-clock"],
] as const)("saved %s access stays connected while execution sleeps", (platform, connectorId) => {
	const phone = { ...device, platform };
	const item = { ...offline, connectorId };
	const saved = deviceStatus({ device: phone, bound: [item] });
	expect(saved).toEqual({ kind: "connected", connected: true, ready: false });
	const absent = { ...phone, status: "offline" as const };
	const lost = deviceStatus({ device: absent, bound: [item] });
	expect(lost).toEqual({ kind: "offline", reason: "offline", connected: true, ready: false });
	expect(combineStatuses([lost, saved])).toEqual(saved);
	expect(deviceStatus({ device: absent, bound: [{ ...item, status: "online" }] })).toMatchObject({
		kind: "unknown",
		connected: true,
		ready: false,
	});
	expect(deviceStatus({ device: phone, bound: [{ ...item, status: "online" }] })).toMatchObject({
		kind: "ready",
		ready: true,
	});
	expect(deviceStatus({ device: phone, bound: [item], snapshotUnavailable: true }).kind).toBe("unknown");
	expect(deviceStatus({ device: phone, bound: [item], permissionStatus: () => "denied" })).toMatchObject({
		reason: "fault",
		ready: false,
	});
	expect(
		deviceStatus({ device: { ...phone, current: false }, bound: [item], permissionStatus: () => "denied" }).kind,
	).toBe("connected");
	expect(deviceStatus({ device: phone, bound: [] })).toMatchObject({ kind: "available", connected: false });
});

test("lost Android permissions need attention while limited iOS access still shows its scope", () => {
	expect(
		deviceStatus({
			device: { ...device, platform: "android" },
			bound: [{ ...offline, connectorId: "android-contacts" }],
			permissionStatus: () => "undetermined",
		}),
	).toMatchObject({ reason: "fault", ready: false });
	expect(
		deviceStatus({
			device: { ...device, platform: "ios" },
			bound: [{ ...offline, connectorId: "apple-photos" }],
			permissionStatus: () => "limited",
		}),
	).toMatchObject({ reason: "limited", ready: false });
});

test("a live control grant cannot substitute for native readiness, and its other capabilities are independent", () => {
	const shared = {
		...write,
		capabilities: { ...write.capabilities, desktop: true, browser: true },
		desktopPermissions: { accessibility: true, screenRecording: true },
	};
	const bound = [shared];
	const controls = { desktop: false, browser: false };
	for (const capability of ["desktop", "browser"] as const) {
		expect(deviceStatus({ device, bound, capability, controls })).toMatchObject({ kind: "issue", ready: false });
		expect(deviceStatus({ device, bound, capability, controls: { ...controls, [capability]: true } }).kind).toBe(
			"ready",
		);
		expect(deviceStatus({ device, bound: [], capability, controls: { ...controls, [capability]: true } }).kind).toBe(
			"available",
		);
	}
	expect(deviceStatus({ device, bound, capability: "terminal", controls }).kind).toBe("ready");
	const remote = { ...device, current: false };
	for (const access of [
		{ accessibility: false, screenRecording: true },
		{ accessibility: true, screenRecording: false },
	]) {
		expect(
			deviceStatus({
				device: remote,
				bound: [{ ...shared, desktopPermissions: access }],
				capability: "desktop",
				controls: { desktop: true },
			}).ready,
		).toBe(false);
	}
});
