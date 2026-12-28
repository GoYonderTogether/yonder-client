// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { keys } from "../query/keys.ts";
import { useMeetingOfflineMerge, useMeetingSpeaker } from "./meetings.ts";

const api = vi.hoisted(() => ({ resolveOfflineMerge: vi.fn(), processMeeting: vi.fn(), setMeetingSpeaker: vi.fn() }));
vi.mock("../query/provider.tsx", () => ({ useApi: () => api }));

function setup() {
	const client = new QueryClient();
	client.setQueryData(keys.me(), { member: { id: "owner" } });
	for (const id of ["a", "b", "both"]) client.setQueryData(keys.meetings.detail(id), { id, segments: [] });
	const pair = {
		state: "merged" as const,
		pairId: "pair",
		mergedId: "both",
		originals: ["a", "b"].map((id) => ({ id, title: id, startedAt: 0, durationMs: 12000 })),
	};
	const wrapper = ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>{children}</QueryClientProvider>
	);
	const { result } = renderHook(() => useMeetingOfflineMerge("both", pair), { wrapper });
	return { client, result, wrapper };
}
test("undo removes the deleted copy from cache and revalidates both sources", async () => {
	const { client, result } = setup();
	api.resolveOfflineMerge.mockResolvedValueOnce({ ok: true });
	await act(async () => {
		await result.current.mutateAsync("undo");
	});
	expect(api.resolveOfflineMerge).toHaveBeenCalledWith("both", { pairId: "pair", action: "undo" });
	expect(client.getQueryData(keys.meetings.detail("both"))).toBeUndefined();
	for (const id of ["a", "b"]) expect(client.getQueryState(keys.meetings.detail(id))?.isInvalidated).toBe(true);
	expect(api.processMeeting).not.toHaveBeenCalled();
	client.clear();
});
test("late undo cannot navigate, invalidate or remove another account's recording", async () => {
	const { client, result } = setup();
	api.resolveOfflineMerge.mockImplementationOnce(async () => {
		client.setQueryData(keys.me(), { member: { id: "next" } });
		return { ok: true };
	});
	await act(async () => {
		expect(await result.current.mutateAsync("undo")).toBeUndefined();
	});
	expect(client.getQueryData(keys.meetings.detail("both"))).toBeDefined();
	expect(client.getQueryState(keys.meetings.detail("a"))?.isInvalidated).toBe(false);
	await expect(result.current.mutateAsync("transcribe")).rejects.toThrow("Recording session changed");
	expect(api.processMeeting).not.toHaveBeenCalled();
	client.clear();
});

test("explicit transcription stays pending until the merged detail has refreshed", async () => {
	const { client, result } = setup();
	let resolve!: () => void;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	const invalidate = vi.spyOn(client, "invalidateQueries");
	invalidate.mockImplementation((filters) => (filters?.queryKey?.at(-1) === "both" ? promise : Promise.resolve()));
	const started = result.current.mutateAsync("transcribe");
	await vi.waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: keys.meetings.detail("both") }));
	expect(api.processMeeting).toHaveBeenCalledWith("both");
	expect(client.isMutating()).toBe(1);
	await act(async () => {
		resolve();
		await started;
	});
	expect(client.isMutating()).toBe(0);
	client.clear();
});

test("a speaker change updates only its own recording and ignores results after switching accounts", async () => {
	const { client, wrapper } = setup();
	const { result } = renderHook(() => useMeetingSpeaker("a"), { wrapper });
	const label = { batch: "2", number: "0", name: "Lin", memberId: "mem_2" };
	api.setMeetingSpeaker.mockResolvedValueOnce({ speakerLabels: [label] });
	await act(async () => {
		await result.current.mutateAsync(label);
	});
	expect(api.setMeetingSpeaker).toHaveBeenCalledWith("a", label);
	expect(client.getQueryData(keys.meetings.detail("a"))).toEqual({ id: "a", segments: [], speakerLabels: [label] });
	expect(client.getQueryData(keys.meetings.detail("b"))).toEqual({ id: "b", segments: [] });
	api.setMeetingSpeaker.mockImplementationOnce(async () => {
		client.setQueryData(keys.me(), { member: { id: "next" } });
		client.setQueryData(keys.meetings.detail("a"), { id: "a" });
		return { speakerLabels: [label] };
	});
	await act(async () => {
		await result.current.mutateAsync(label);
	});
	expect(client.getQueryData(keys.meetings.detail("a"))).toEqual({ id: "a" });
	await expect(result.current.mutateAsync(label)).rejects.toThrow("Recording session changed");
	expect(api.setMeetingSpeaker).toHaveBeenCalledTimes(2);
	client.clear();
});
