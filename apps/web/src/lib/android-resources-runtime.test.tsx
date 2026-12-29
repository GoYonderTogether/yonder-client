// @vitest-environment jsdom
import { act, render, waitFor } from "@testing-library/react";
import type { ConnectorCommand } from "@yonder/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { setup } from "./local-files-runtime.mock.ts";

const native = vi.hoisted(() => ({
	readyAndroidGrants: vi.fn(),
	executeAndroidResource: vi.fn(),
	revokeAndroidGrant: vi.fn(async () => {}),
	cancelAndroidResource: vi.fn(async () => {}),
}));
vi.mock("./android-resources.ts", () => native);

const clock = {
	id: "con_clock",
	revision: 2,
	connectorId: "android-clock",
	scope: "device",
	deviceId: "dev_a",
	capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
} as const;
function dispatch(id: string, revision = 2, expiresAt = Date.now() + 30000) {
	const command: ConnectorCommand = {
		...clock,
		connectionId: clock.id,
		id,
		revision,
		operation: "android_clock_timer",
		path: "",
		args: { android: { seconds: 60 } },
		expiresAt: new Date(expiresAt).toISOString(),
	};
	return act(async () =>
		setup.event({ type: "connector.command", command, eventId: id, at: new Date().toISOString() }),
	);
}

afterEach(() => {
	vi.clearAllMocks();
	setup.resetConnections();
	setup.status("open");
});

async function mount() {
	const { AndroidResourcesRuntime } = await import("./android-resources-runtime.tsx");
	setup.connections.set([clock]);
	native.readyAndroidGrants.mockImplementation(async (_, grants) => grants);
	native.executeAndroidResource.mockResolvedValue({
		kind: "android_clock_timer",
		items: [{ status: "clock_request_dispatched" }],
		more: false,
	});
	const app = render(<AndroidResourcesRuntime />);
	await waitFor(() => expect(setup.realtime.send).toHaveBeenCalled());
	return app;
}

test("a lost receipt and socket reconnect cannot start a second timer for a completed command", async () => {
	const app = await mount();
	try {
		setup.submit.mockRejectedValueOnce(new Error("offline"));
		await dispatch("timer");
		expect(setup.submit).toHaveBeenCalledOnce();
		await act(async () => {
			setup.status("closed");
			setup.status("open");
		});
		await dispatch("timer");
		expect(native.executeAndroidResource).toHaveBeenCalledOnce();
		await dispatch("another");
		expect(native.executeAndroidResource).toHaveBeenCalledTimes(2);
	} finally {
		app.unmount();
	}
});

test("revoking and renewing a grant never revives replayed or stale commands", async () => {
	const app = await mount();
	try {
		await dispatch("timer");
		await act(async () => setup.connections.set([]));
		expect(native.revokeAndroidGrant).toHaveBeenCalledWith(setup.context, clock.id);
		await dispatch("blocked");
		await act(async () => setup.connections.set([{ ...clock, revision: 3 }]));
		await dispatch("timer");
		await dispatch("stale");
		await dispatch("expired", 3, Date.now() - 1);
		expect(native.executeAndroidResource).toHaveBeenCalledOnce();
		await dispatch("fresh", 3);
		expect(native.executeAndroidResource).toHaveBeenCalledTimes(2);
	} finally {
		app.unmount();
	}
});
