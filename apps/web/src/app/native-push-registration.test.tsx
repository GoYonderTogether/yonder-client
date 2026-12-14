// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import type { PushTokenRegistration } from "@yonder/protocol";
import { expect, test, vi } from "vitest";
import { readPushStatus } from "../lib/notification-permission.ts";
import { NativePushRegistration } from "./native-push-registration.tsx";

const native = vi.hoisted(() => ({
	status: vi.fn(async () => "granted"),
	unregister: vi.fn(),
	callback: undefined as ((token: PushTokenRegistration) => void) | undefined,
	read: vi.fn<() => Promise<PushTokenRegistration | null>>(),
	register: vi.fn<() => Promise<void>>(),
}));

vi.mock("@yonder/ui-data", () => {
	const data = { api: { registerPushToken: native.register, unregisterPushToken: native.unregister }, client: {} };
	return { useData: () => data, usePerson: () => ({ id: "mem_owner" }) };
});
vi.mock("../lib/native-notifications.ts", () => ({
	listenNativePushRegistration: async (callback: typeof native.callback) => {
		native.callback = callback;
		return () => {
			native.callback = undefined;
		};
	},
	nativeNotificationPermission: native.status,
	nativePushRegistration: native.read,
}));
vi.mock("../updates/drivers.ts", () => ({ updatePlatform: () => null }));

test("iOS retries the delayed APNs token when the connection returns without changing focus", async () => {
	const token = { provider: "apns", token: "0011223344556677", environment: "production" } as const;
	native.read.mockResolvedValueOnce(null).mockResolvedValue(token);
	native.register.mockRejectedValueOnce(new TypeError("network unavailable")).mockResolvedValue(undefined);

	render(<NativePushRegistration />);
	await act(async () => {});
	expect(native.read).toHaveBeenCalledTimes(1);
	expect(native.register).not.toHaveBeenCalled();

	await act(async () => native.callback?.(token));
	expect(native.register).toHaveBeenCalledExactlyOnceWith(token);

	await act(async () => window.dispatchEvent(new Event("online")));
	expect(native.register.mock.calls).toEqual([[token], [token]]);

	await act(async () => window.dispatchEvent(new Event("online")));
	expect(native.register).toHaveBeenCalledTimes(2);
});

test("a temporarily unavailable token retries without a focus change, then stops once registered", async () => {
	vi.useFakeTimers();
	try {
		const token = { provider: "apns", token: "0011223344556677" } as const;
		native.read.mockReset().mockResolvedValueOnce(null).mockResolvedValue(token);
		native.register.mockReset().mockResolvedValue(undefined);
		const view = render(<NativePushRegistration />);
		await act(async () => {});
		expect(readPushStatus()).toBe("unavailable");
		await act(async () => {
			await vi.advanceTimersByTimeAsync(2000);
		});
		expect(native.register).toHaveBeenCalledExactlyOnceWith(token);
		expect(readPushStatus()).toBe("ready");
		await act(async () => {
			await vi.advanceTimersByTimeAsync(30000);
		});
		expect(native.read).toHaveBeenCalledTimes(2);
		view.unmount();
		expect(readPushStatus()).toBe("pending");
	} finally {
		vi.useRealTimers();
	}
});

test.each(["unsupported", "denied"])("an installation with %s permission drops its old token", async (state) => {
	native.status.mockResolvedValueOnce(state);
	native.unregister.mockReset();
	native.read.mockClear();
	render(<NativePushRegistration />);
	await act(async () => {});
	expect(native.unregister).toHaveBeenCalledOnce();
	expect(native.read).not.toHaveBeenCalled();
	expect(readPushStatus()).toBe("pending");
});
