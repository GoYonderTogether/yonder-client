// @vitest-environment jsdom
import { getIdentifier } from "@tauri-apps/api/app";
import { renderHook } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { beginDeviceWork } from "../lib/device-work.ts";
import { localTasksForUpdate } from "../lib/local-task-run.ts";
import {
	canRestartWith,
	readRestartImpact,
	registerDeviceUpdateGuard,
	useDeviceUpdate,
} from "./device-update-runtime.ts";
import { useOfferedUpdate, useUpdater } from "./provider.tsx";
import { createUpdater } from "./state.ts";

vi.mock("./provider.tsx", () => ({
	useUpdater: vi.fn(),
	useOfferedUpdate: vi.fn(() => null),
	useUpdateSettings: () => null,
}));
vi.mock("../lib/local-files.ts", () => ({
	useLocalFilesContext: () => ({ ownerId: "owner", deviceId: "device", sessionId: "session" }),
}));
vi.mock("../lib/local-task-run.ts", () => ({ localTasksForUpdate: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ getIdentifier: vi.fn() }));

test.each(["wait", "interrupt"] as const)(
	"%s policy honors in-flight device work and the scoped local task",
	async (policy) => {
		vi.useFakeTimers();
		const persist = vi.fn(async () => true);
		const install = vi.fn(async () => {});
		const authorized = vi.fn(async () => true);
		const updater = createUpdater({
			platform: "desktop",
			check: async () => ({ version: "1.2.3", required: false, download: async () => {}, install }),
		});
		vi.mocked(useUpdater).mockReturnValue(updater);
		const stop = vi.fn(async () => {
			vi.mocked(localTasksForUpdate).mockReturnValue([]);
		});
		vi.mocked(localTasksForUpdate).mockReturnValue([{ id: "task", title: "Test task", stop }]);
		const finishWork = beginDeviceWork();
		const unregister = registerDeviceUpdateGuard(() => ({
			recording: false,
			shortVoice: false,
			busy: () => false,
			persist,
		}));
		const hook = renderHook(() => useDeviceUpdate("macos"));
		try {
			await expect(hook.result.current.update(policy, () => true, authorized)).resolves.toEqual({ state: "requested" });
			await vi.advanceTimersByTimeAsync(1);
			expect(hook.result.current.readState()).toBe("waiting");
			expect(stop).not.toHaveBeenCalled();
			expect(install).not.toHaveBeenCalled();

			finishWork();
			await vi.advanceTimersByTimeAsync(1_000);
			expect(install).not.toHaveBeenCalled();
			expect(stop).toHaveBeenCalledTimes(policy === "interrupt" ? 1 : 0);

			vi.mocked(localTasksForUpdate).mockReturnValue([]);
			await vi.advanceTimersByTimeAsync(1_000);
			expect(persist).toHaveBeenCalledOnce();
			expect(authorized).toHaveBeenCalledTimes(policy === "interrupt" ? 2 : 1);
			expect(install).toHaveBeenCalledOnce();
		} finally {
			hook.unmount();
			unregister();
			finishWork();
			vi.useRealTimers();
		}
	},
);

test("headless App Store lookup skips an iPhone installed with another bundle ID", async () => {
	vi.useFakeTimers();
	const readOffer = vi.fn(async () => null);
	vi.mocked(useUpdater).mockReturnValue(null);
	vi.mocked(useOfferedUpdate).mockReturnValue({
		offer: null,
		enabled: false,
		selection: undefined,
		dismiss: vi.fn(),
		acknowledge: vi.fn(),
		readOffer,
		refresh: async () => null,
	});
	vi.mocked(getIdentifier).mockResolvedValue("net.yonderbot.ios");
	const hook = renderHook(() => useDeviceUpdate("ios"));
	try {
		await expect(
			hook.result.current.update(
				"wait",
				() => true,
				async () => true,
			),
		).resolves.toEqual({ state: "requested" });
		await vi.advanceTimersByTimeAsync(1);
		expect(hook.result.current.readState()).toBe("no_app_store_offer");
		expect(readOffer).not.toHaveBeenCalled();
	} finally {
		hook.unmount();
		vi.mocked(useOfferedUpdate).mockReturnValue(null);
		vi.useRealTimers();
	}
});

const idle = { recording: false, shortVoice: false, busy: () => false, persist: async () => true };

test("only live recording requires consent, and consent cannot cover a different recording", () => {
	const recordingInfo = { id: "one", title: "Design meeting", paused: false };
	const live = { ...idle, recording: true, recordingInfo };
	const { items, blocked } = readRestartImpact(live);
	expect(blocked).toBe(false);
	expect(items).toEqual([{ kind: "recording", id: "one", title: "Design meeting", recovery: "resume" }]);
	expect(canRestartWith(live, [])).toBe(false);
	expect(canRestartWith(live, items)).toBe(true);
	expect(canRestartWith({ ...live, recordingInfo: { ...recordingInfo, id: "two" } }, items)).toBe(false);
	expect(canRestartWith(idle, items)).toBe(true);
	expect(canRestartWith({ ...live, recordingInfo: { ...recordingInfo, paused: true } }, [])).toBe(true);
	expect(canRestartWith({ ...idle, recording: true }, [])).toBe(false);
	expect(canRestartWith({ ...idle, shortVoice: true }, [])).toBe(false);
});

test("wait for local work without stopping it or disclosing another session's task", () => {
	const context = { ownerId: "one", deviceId: "two", sessionId: "three" };
	const guard = { ...idle, context };
	const stop = vi.fn();
	vi.mocked(localTasksForUpdate).mockReturnValue([{ id: "task", title: "Review slides", stop }]);
	const done = beginDeviceWork({ context, id: "connector", botName: "Editor", title: "Read document" });
	const other = beginDeviceWork({
		context: { ...context, sessionId: "other" },
		id: "private",
		title: "Private request",
	});
	try {
		const { items, blocked } = readRestartImpact(guard);
		expect(blocked).toBe(true);
		expect(items).toEqual([
			{ id: "connector", kind: "background", botName: "Editor", title: "Read document", recovery: "wait" },
			{ id: "task", kind: "task", title: "Review slides", recovery: "wait" },
		]);
		expect(canRestartWith(guard, items)).toBe(false);
		expect(stop).not.toHaveBeenCalled();
		done();
		vi.mocked(localTasksForUpdate).mockReturnValue([]);
		expect(readRestartImpact(guard)).toEqual({ items: [], blocked: true });
		other();
		expect(canRestartWith(guard, [])).toBe(true);
	} finally {
		done();
		other();
		vi.mocked(localTasksForUpdate).mockReturnValue([]);
	}
});
