// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useRecordingSpace } from "./use-recording-space.ts";

const api = { getStorageQuota: vi.fn() };
const query = new QueryClient();
const notice = { show: vi.fn(), dismiss: vi.fn() };
vi.mock("@yonder/ui-data", () => ({ useData: () => ({ api }), useDataQueryClient: () => query }));
vi.mock("../features/me/index.ts", () => ({ useChatQuotaNavigation: () => vi.fn() }));
vi.mock("../features/shared/notice.tsx", () => ({ useScopedNotice: () => notice }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: String }) }));
afterEach(() => {
	query.clear();
	vi.useRealTimers();
	vi.resetAllMocks();
});
const capacity = (limitBytes: number) => ({ total: { limitBytes, usedBytes: 10 } });

test("the first quota read can fail before a successful upgrade", async () => {
	vi.useFakeTimers();
	api.getStorageQuota.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(capacity(100));
	const resume = vi.fn();
	const { result, unmount } = renderHook(() => useRecordingSpace("owner"));
	try {
		await act(async () => result.current(new AbortController().signal, resume, true));
		expect(notice.show).not.toHaveBeenCalled();
		expect(resume).not.toHaveBeenCalled();
		await act(async () => vi.advanceTimersByTimeAsync(60000));
		expect(resume).toHaveBeenCalledOnce();
		await act(async () => vi.advanceTimersByTimeAsync(60000));
		expect(api.getStorageQuota).toHaveBeenCalledTimes(2);
	} finally {
		unmount();
	}
});

test("shared capacity changes wake remaining recordings only, and aborting the last one stops polling", async () => {
	vi.useFakeTimers();
	api.getStorageQuota.mockResolvedValue(capacity(11));
	const a = new AbortController(),
		b = new AbortController();
	const first = vi.fn(),
		second = vi.fn();
	const { result, unmount } = renderHook(() => useRecordingSpace("owner"));
	try {
		await act(async () => {
			result.current(a.signal, first);
			result.current(b.signal, second);
		});
		expect(notice.show).toHaveBeenCalledOnce();
		act(() => a.abort());
		await act(async () => vi.advanceTimersByTimeAsync(60000));
		expect(second).not.toHaveBeenCalled();
		act(() => {
			query.setQueryData(["storage-quota"], capacity(200));
		});
		expect(first).not.toHaveBeenCalled();
		expect(second).toHaveBeenCalledOnce();
		expect(notice.dismiss).toHaveBeenCalledWith("full");
		await act(async () => result.current(b.signal, second));
		act(() => b.abort());
		await act(async () => vi.advanceTimersByTimeAsync(180000));
		expect(api.getStorageQuota).toHaveBeenCalledTimes(3);
		expect(second).toHaveBeenCalledOnce();
	} finally {
		unmount();
	}
});
