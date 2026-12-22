// @vitest-environment jsdom
import { render, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { setup } from "./local-files-runtime.mock.ts";

import { LocalFilesRuntime } from "./local-files-runtime.tsx";

const android = vi.hoisted(() => ({ configure: vi.fn(async () => undefined), ready: vi.fn() }));
vi.mock("./android-resources.ts", () => ({
	configureAndroidPhotoCopySync: android.configure,
	readyAndroidGrants: android.ready,
}));

test.each(["limited", "full"] as const)(
	"photo access (%s) reports readiness without starting copy sync",
	async (accessMode) => {
		const { AndroidResourcesRuntime } = await import("./android-resources-runtime.tsx");
		const ready = [{ id: "con_photos", revision: 1, accessMode }];
		for (const connectorId of ["apple-photos", "android-photos"] as const) {
			setup.connections.set([
				{
					id: "con_photos",
					deviceId: "dev_a",
					revision: 1,
					scope: "device",
					connectorId,
					capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
				},
			]);
			setup.readyApple.mockResolvedValue(ready);
			android.ready.mockResolvedValue(ready);
			setup.realtime.send.mockClear();
			const { unmount } = render(
				connectorId === "apple-photos" ? <LocalFilesRuntime files={false} apple /> : <AndroidResourcesRuntime />,
			);
			try {
				await waitFor(() =>
					expect(setup.realtime.send).toHaveBeenCalledWith({ type: "connector.ready", connections: ready }),
				);
			} finally {
				unmount();
			}
		}
		expect.soft(setup.configureApple).not.toHaveBeenCalled();
		expect.soft(android.configure).not.toHaveBeenCalled();
	},
);
