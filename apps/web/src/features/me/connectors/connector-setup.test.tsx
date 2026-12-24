// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { useSetupConnectors } from "./connector-setup.tsx";

const state = vi.hoisted(() => ({
	catalog: vi.fn((apple: boolean) => ({
		data: {
			items: apple
				? [
						{ id: "apple-calendar", platforms: ["ios", "macos"] },
						{ id: "apple-photos", platforms: ["ios", "macos"] },
						{ id: "apple-notes", platforms: ["macos"] },
					]
				: [],
		},
	})),
	connections: vi.fn((_options: { apple: boolean }) => ({
		data: { items: [] as { connectorId: string; deviceId: string; status: string }[] },
	})),
}));
vi.mock("@yonder/ui-data", () => ({
	useConnectorCatalog: state.catalog,
	useConnectors: state.connections,
	useDevices: () => ({ data: { items: [{ id: "phone", platform: "ios", current: true }] } }),
}));

test("iOS setup opts into the Apple catalog and lists only usable connectors for this device", () => {
	const native = { supported: true, supports: () => true, authorize: vi.fn(), revoke: vi.fn() };
	const setup = renderHook(() => useSetupConnectors(native));
	expect(state.catalog).toHaveBeenCalledWith(true, false, true);
	expect(state.connections).toHaveBeenCalledWith({ apple: true, appleFiles: true });
	expect(setup.result.current.definitions.map(({ id }) => id)).toEqual(["apple-calendar", "apple-photos"]);
	expect(renderHook(() => useSetupConnectors()).result.current.definitions).toEqual([]);
	expect(state.catalog).toHaveBeenLastCalledWith(true, false, false);
});

test.each([
	[7, ["apple-calendar", "apple-photos", "apple-contacts"], true],
	[4, ["apple-calendar", "apple-photos"], true],
	[5, ["apple-calendar", "apple-photos"], false],
	[5, ["apple-contacts", "apple-contacts-write", "apple-photos"], false],
	[5, ["apple-calendar", "apple-calendar", "apple-photos"], false],
	[0, [], false],
] as const)("welcome threshold for %i local cards and %j grants", (count, ids, skip) => {
	const cards = [
		"apple-calendar",
		"apple-photos",
		"apple-contacts",
		"apple-reminders",
		"apple-music",
		"apple-alarms",
		"apple-alarms-write",
	].slice(0, count);
	if (cards.includes("apple-contacts")) cards.push("apple-contacts-write");
	state.catalog.mockReturnValueOnce({ data: { items: cards.map((id) => ({ id, platforms: ["ios"] })) } });
	const grants = ids.map((connectorId) => ({ connectorId, deviceId: "phone", status: "offline" }));
	state.connections.mockReturnValueOnce({
		data: { items: [...grants, { connectorId: "apple-reminders", deviceId: "other", status: "online" }] },
	});
	const adapter = { supported: true, supports: () => true, authorize: vi.fn(), revoke: vi.fn() };
	expect(renderHook(() => useSetupConnectors(adapter)).result.current.skipWelcome).toBe(skip);
});

test("a confirmed OS denial is excluded even when the old phone grant still exists", () => {
	state.connections.mockReturnValueOnce({
		data: { items: [{ connectorId: "apple-photos", deviceId: "phone", status: "offline" }] },
	});
	const adapter = {
		supported: true,
		supports: () => true,
		permissionStatus: () => "denied" as const,
		authorize: vi.fn(),
		revoke: vi.fn(),
	};
	expect(renderHook(() => useSetupConnectors(adapter)).result.current.skipWelcome).toBe(false);
});
