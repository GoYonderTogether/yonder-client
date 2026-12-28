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

test("a bound Mac refuses other devices and discards a late fix after revocation", async () => {
	vi.spyOn(document, "hasFocus").mockReturnValue(false);
	setup.connections.set([location]);
	setup.readyApple.mockResolvedValueOnce([{ id: location.id, revision: 4, toolsVersion: 16 }]).mockResolvedValue([]);
	let finish!: (result: unknown) => void;
	setup.executeApple.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			}),
	);
	const ui = render(<LocalFilesRuntime apple />);
	const dispatch = (id: string, deviceId: string) =>
		act(async () => {
			setup.event({
				type: "connector.command",
				eventId: id,
				at: new Date().toISOString(),
				command: {
					...location,
					deviceId,
					id,
					connectionId: location.id,
					operation: "apple_location_current",
					args: {},
					path: "",
					expiresAt: new Date(Date.now() + 5000).toISOString(),
				},
			});
		});
	try {
		await act(async () => {});
		expect(setup.data.api.deviceLocationPolicy).not.toHaveBeenCalled();
		await dispatch("mac", "dev_a");
		expect(setup.executeApple).toHaveBeenCalledOnce();
		await dispatch("wrong", "other");
		expect(setup.executeApple).toHaveBeenCalledOnce();
		expect(setup.submit).toHaveBeenCalledWith("wrong", { ok: false, error: "permission_denied" });
		await act(async () => setup.revoke(location.id));
		expect(setup.cancelApple).toHaveBeenCalledWith("mac");
		await act(async () => finish({ kind: "apple_location_current", deviceId: "dev_a" }));
		expect(setup.submit).not.toHaveBeenCalledWith("mac", expect.anything());
	} finally {
		ui.unmount();
	}
});

test.each([
	{ files: false, revision: 3, toolsVersion: 14 },
	{ files: false, revision: 4, toolsVersion: 14 },
	{ files: true, revision: 3, toolsVersion: 16 },
	{ files: true, revision: 4, toolsVersion: 16 },
])(
	"Apple v$toolsVersion restores only the exact device binding (revision $revision)",
	async ({ files, revision, toolsVersion }) => {
		// Mac can answer a targeted read while unfocused. Mobile must remain visible.
		vi.spyOn(document, "hasFocus").mockReturnValue(!files);
		vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
		setup.connections.set([location]);
		setup.readyApple
			.mockResolvedValueOnce([])
			.mockResolvedValue(revision === 4 ? [{ id: location.id, revision: 4, toolsVersion }] : []);
		setup.data.api.deviceLocationPolicy.mockResolvedValue({
			current: true,
			connectionId: location.id,
			connectionRevision: revision,
		});
		const ui = render(<LocalFilesRuntime apple files={files} />);
		await act(async () => {});
		expect(setup.writeApple).toHaveBeenCalledTimes(revision === 4 ? 1 : 0);
		expect(setup.realtime.send).toHaveBeenLastCalledWith({
			type: "connector.ready",
			connections: revision === 4 ? [{ id: location.id, revision: 4, toolsVersion }] : [],
		});
		const fix = {
			kind: "apple_location_current",
			deviceId: "dev_a",
			latitude: 1,
			longitude: 2,
			horizontalAccuracyMeters: 50,
			acquiredAtMs: Date.now(),
			approximate: !files,
			...(files ? { address: "Test address" } : {}),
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
					args: files ? { includeAddress: true } : {},
					path: "",
					expiresAt: new Date(Date.now() + 5000).toISOString(),
				},
			});
		});
		expect(setup.executeApple).toHaveBeenCalledTimes(revision === 4 ? 1 : 0);
		if (files && revision === 4) {
			expect(setup.executeApple).toHaveBeenCalledWith(
				setup.context,
				expect.objectContaining({
					deviceId: setup.context.deviceId,
					operation: "apple_location_current",
					args: { includeAddress: true },
				}),
			);
		}
		expect(setup.submit).toHaveBeenCalledWith(
			"cmd_one",
			revision === 4 ? { ok: true, result: fix } : { ok: false, error: "permission_denied" },
		);
		ui.unmount();
	},
);
