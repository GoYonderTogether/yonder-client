// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const { invoke, listen } = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ listen }) }));
vi.mock("@yonder/ui-data", () => ({
	useSessionStore: (select: (state: { status: "signed-in" }) => unknown) => select({ status: "signed-in" }),
	useMe: () => ({ data: { member: { id: "mem_a" } } }),
	useDevices: () => ({ data: { items: [] } }),
	useSessions: () => ({ data: { items: [{ id: "ses_a", deviceId: "dev_a", current: true }] } }),
}));

import {
	createLocalFilesAdapter,
	localFilesSupported,
	onLocalFilesChanged,
	resetLocalFiles,
	useLocalFilesAdapter,
} from "./local-files.ts";

afterEach(() => {
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
	vi.restoreAllMocks();
	invoke.mockReset();
	listen.mockReset();
});

test("explicit authorization preserves scope, capabilities and revision without selecting a folder", async () => {
	expect(localFilesSupported()).toBe(false);
	Object.defineProperty(window, "__TAURI_INTERNALS__", {
		value: { metadata: { currentWindow: { label: "main" } } },
		configurable: true,
	});
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
	const context = { ownerId: "mem_a", deviceId: "dev_a", sessionId: "ses_a" };
	const adapter = createLocalFilesAdapter(context);
	const listener = vi.fn();
	const stop = onLocalFilesChanged(listener);
	const config = {
		id: "con_a",
		connectorId: "local-files" as const,
		scope: "device" as const,
		capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
		revision: 2,
	};
	await adapter.authorize(config);
	expect(invoke).toHaveBeenCalledWith("local_files_activate", { context });
	expect(invoke).toHaveBeenCalledWith("local_files_authorize", { context, config });
	expect(invoke.mock.calls.some(([name]) => name === "local_files_choose")).toBe(false);
	await adapter.revoke("con_a");
	expect(listener).toHaveBeenLastCalledWith("con_a");
	await resetLocalFiles();
	expect(invoke).toHaveBeenLastCalledWith("local_files_reset", {});
	expect(listener).toHaveBeenCalledTimes(3);
	stop();
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
	expect(localFilesSupported()).toBe(false);
});

test("a failed native authorization surfaces the real error and notifies nobody", async () => {
	Object.defineProperty(window, "__TAURI_INTERNALS__", {
		value: { metadata: { currentWindow: { label: "main" } } },
		configurable: true,
	});
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
	const context = { ownerId: "mem_a", deviceId: "dev_a", sessionId: "ses_a" };
	const adapter = createLocalFilesAdapter(context);
	const listener = vi.fn();
	const stop = onLocalFilesChanged(listener);
	invoke.mockImplementation(async (name: string) => {
		if (name === "local_files_authorize") throw new Error("permission_denied");
	});
	await expect(
		adapter.authorize({
			id: "con_a",
			connectorId: "local-files",
			scope: "device",
			capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
			revision: 2,
		}),
	).rejects.toThrow("permission_denied");
	expect(listener).not.toHaveBeenCalled();
	stop();
});

test("Apple preflight returns newly granted limited access over an earlier denied snapshot", async () => {
	const context = { ownerId: "mem_a", deviceId: "dev_a", sessionId: "ses_a" };
	const adapter = createLocalFilesAdapter(context, { "apple-contacts": "denied" });
	const listener = vi.fn();
	const stop = onLocalFilesChanged(listener);
	try {
		invoke.mockResolvedValueOnce("limited");
		await expect(adapter.prepare?.("apple-contacts")).resolves.toBe("limited");
		expect(invoke).toHaveBeenCalledWith("plugin:yonder-apple-resources|request_permission", {
			connectorId: "apple-contacts",
		});
		expect(listener).toHaveBeenCalledOnce();
	} finally {
		stop();
	}
});

test("updates Apple permissions in place when the native Mac window regains focus", async () => {
	Object.defineProperty(window, "__TAURI_INTERNALS__", {
		value: { metadata: { currentWindow: { label: "main" } } },
		configurable: true,
	});
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
	vi.spyOn(document, "hasFocus").mockReturnValue(false);
	let onFocus: (() => void) | undefined;
	const stop = vi.fn();
	listen.mockImplementation(async (_name, listener) => {
		onFocus = listener;
		return stop;
	});
	const reminders = "apple-reminders";
	const remindersWrite = "apple-reminders-write";
	invoke.mockResolvedValueOnce({ [reminders]: "denied", [remindersWrite]: "denied" });
	const { result, unmount } = renderHook(useLocalFilesAdapter);
	await waitFor(() => expect(result.current?.permissionStatus?.(reminders)).toBe("denied"));
	await waitFor(() => expect(listen).toHaveBeenCalledWith("tauri://focus", expect.any(Function)));

	invoke.mockResolvedValueOnce({ [reminders]: "granted", [remindersWrite]: "granted" });
	act(() => onFocus?.());
	await waitFor(() => expect(result.current?.permissionStatus?.(reminders)).toBe("granted"));
	expect(result.current?.permissionStatus?.(remindersWrite)).toBe("granted");
	unmount();
	await waitFor(() => expect(stop).toHaveBeenCalledOnce());
});
