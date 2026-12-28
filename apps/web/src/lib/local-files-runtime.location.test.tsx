// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { setup } from "./local-files-runtime.mock.ts";
import { LocalFilesRuntime } from "./local-files-runtime.tsx";

const location = {
	id: "con_location",
	deviceId: "dev_a",
	revision: 4,
	scope: "device",
	connectorId: "apple-location",
	capabilities: { fileTools: false, terminal: false, browser: false, desktop: false },
} as const;
afterEach(() => {
	vi.restoreAllMocks();
	vi.clearAllMocks();
	setup.resetConnections();
});

test.each([3, 4])("iPhone restores only the approved binding at the same revision (%i)", async (revision) => {
	vi.spyOn(document, "hasFocus").mockReturnValue(true);
	vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
	setup.connections.set([location]);
	setup.readyApple.mockResolvedValueOnce([]).mockResolvedValue([{ id: location.id, revision: 4, toolsVersion: 14 }]);
	setup.data.api.deviceLocationPolicy.mockResolvedValue({
		current: true,
		connectionId: location.id,
		connectionRevision: revision,
	});
	const ui = render(<LocalFilesRuntime apple files={false} />);
	await act(async () => {});
	expect(setup.writeApple).toHaveBeenCalledTimes(revision === 4 ? 1 : 0);
	expect(setup.realtime.send).toHaveBeenLastCalledWith({
		type: "connector.ready",
		connections: revision === 4 ? [{ id: location.id, revision: 4, toolsVersion: 14 }] : [],
	});
	const fix = {
		kind: "apple_location_current",
		deviceId: "dev_a",
		latitude: 1,
		longitude: 2,
		horizontalAccuracyMeters: 50,
		acquiredAtMs: Date.now(),
		approximate: true,
	};
	setup.executeApple.mockResolvedValue(fix);
	await act(async () => {
		setup.event({
			type: "connector.command",
			eventId: "test",
			at: new Date().toISOString(),
			command: {
				...location,
				id: "cmd_one",
				connectionId: location.id,
				operation: "apple_location_current",
				args: {},
				path: "",
				expiresAt: new Date(Date.now() + 5000).toISOString(),
			},
		});
	});
	expect(setup.executeApple).toHaveBeenCalledTimes(revision === 4 ? 1 : 0);
	expect(setup.submit).toHaveBeenCalledWith(
		"cmd_one",
		revision === 4 ? { ok: true, result: fix } : { ok: false, error: "permission_denied" },
	);
	ui.unmount();
});
