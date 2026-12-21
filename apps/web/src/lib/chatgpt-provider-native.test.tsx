// @vitest-environment jsdom
import { render, renderHook } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { useChatGptProvider } from "./chatgpt-provider-native.ts";
import { DeviceModelRuntime, waitForDeviceModelScope } from "./device-model-runtime.tsx";
import type { LocalFilesContext } from "./local-files.ts";

const desktop = vi.hoisted(() => ({
	context: null as LocalFilesContext | null,
	invoke: vi.fn(),
}));
const realtime = vi.hoisted(() => ({
	status: "closed",
	subscribe: () => () => {},
	subscribeEvents: () => () => {},
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: desktop.invoke }));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useData: () => ({ realtime }),
	useSceneActions: () => ({ save: { mutateAsync: vi.fn() } }),
	useProviderActions: () => ({ setDefaultOrder: { mutateAsync: vi.fn() } }),
	useProviders: () => ({ data: undefined }),
}));
vi.mock("./local-files.ts", () => ({
	localFilesSupported: () => true,
	useLocalFilesContext: () => desktop.context,
}));

test("device sign-out invalidates a stale ChatGPT adapter even without a cloud connection", async () => {
	const first = { ownerId: "m1", deviceId: "d1", sessionId: "s1" };
	const second = { ownerId: "m2", deviceId: "d1", sessionId: "s2" };
	let nativeContext: LocalFilesContext | null = null;
	desktop.invoke.mockImplementation(async (command, { context }) => {
		switch (command) {
			case "device_model_activate":
				nativeContext = context;
				break;
			case "device_model_reset":
				if (nativeContext === context) nativeContext = null;
				break;
			case "chatgpt_provider_read":
				if (nativeContext !== context) throw new Error("device_unavailable");
				return null;
		}
	});
	desktop.context = first;
	const runtime = render(<DeviceModelRuntime />);
	const hook = renderHook(() => useChatGptProvider());
	const stale = hook.result.current;
	expect(stale).toBeDefined();
	await expect(stale?.read()).resolves.toBeNull();

	desktop.context = second;
	runtime.rerender(<DeviceModelRuntime />);
	hook.rerender();
	await expect(hook.result.current?.read()).resolves.toBeNull();
	await expect(stale?.read()).rejects.toThrow("device_unavailable");
	expect(nativeContext).toBe(second);

	runtime.unmount();
	await waitForDeviceModelScope();
	expect(nativeContext).toBeNull();
});
