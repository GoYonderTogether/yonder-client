// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { ApiError } from "@yonder/api-client";
import type { Schedule } from "@yonder/protocol";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { keys } from "../query/keys.ts";
import { applyServerEvent } from "../realtime/events.ts";
import { useSchedule } from "./schedules.ts";

const api = vi.hoisted(() => ({ schedule: vi.fn() }));
vi.mock("../query/provider.tsx", () => ({ useApi: () => api }));

const plan: Schedule = {
	id: "gone",
	conversationId: "chat",
	goalId: null,
	title: "Old plan",
	instruction: "Check",
	action: "task",
	message: null,
	kind: "daily",
	at: "18:45",
	weekdays: [],
	timezone: "Asia/Shanghai",
	status: "active",
	nextRunAt: null,
	lastRunAt: null,
	lastResult: null,
	createdBy: "user",
	recentRuns: [],
	createdAt: "2026-12-23T00:00:00Z",
	version: 1,
};
const neighbor = { ...plan, id: "other", title: "Other" };
const items = [plan, neighbor];
const watches = { schedules: items, goals: [{ id: "goal" }], connectors: [{ connectorId: "photos" }] };
function setup() {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(keys.schedules.list(), { items });
	client.setQueryData(keys.watches(), watches);
	const open = () =>
		renderHook(() => useSchedule(plan.id), {
			wrapper: ({ children }: { children: ReactNode }) => (
				<QueryClientProvider client={client}>{children}</QueryClientProvider>
			),
		});
	return { client, open };
}

test("a detail 404 removes only that plan from both lists, including after older reads resolve", async () => {
	const { client, open } = setup();
	let release!: () => void;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const old = Promise.allSettled([
		client.fetchQuery({
			queryKey: keys.schedules.list(),
			queryFn: async () => {
				await gate;
				return { items };
			},
		}),
		client.fetchQuery({
			queryKey: keys.watches(),
			queryFn: async () => {
				await gate;
				return watches;
			},
		}),
	]);
	const error = new ApiError({ code: "not_found", status: 404, message: "gone" });
	api.schedule.mockRejectedValueOnce(error);
	const { result } = open();
	await waitFor(() => expect(result.current.error).toBe(error));
	const check = () => {
		expect(client.getQueryData(keys.schedules.list())).toEqual({ items: [neighbor] });
		expect(client.getQueryData(keys.watches())).toEqual({ ...watches, schedules: [neighbor] });
	};
	check();
	release();
	await old;
	check();
});

test("a network failure cannot remove a plan", async () => {
	const { client, open } = setup();
	api.schedule.mockRejectedValueOnce(new Error("offline"));
	const { result } = open();
	await waitFor(() => expect(result.current.isError).toBe(true));
	expect(client.getQueryData(keys.schedules.list())).toEqual({ items });
	expect(client.getQueryData(keys.watches())).toEqual(watches);
});

test("schedule.changed invalidates both lists through their existing key prefixes", () => {
	const { client } = setup();
	applyServerEvent(client, { type: "schedule.changed", schedule: plan, eventId: "event", at: plan.createdAt });
	expect(client.getQueryState(keys.schedules.list())?.isInvalidated).toBe(true);
	expect(client.getQueryState(keys.watches())?.isInvalidated).toBe(true);
});

test("a superseded detail request cannot discard a newer plan", async () => {
	const { client, open } = setup();
	let reject!: (error: ApiError) => void;
	const pending = new Promise<Schedule>((_, fail) => {
		reject = fail;
	});
	api.schedule.mockReturnValueOnce(pending);
	const { unmount } = open();
	unmount();
	reject(new ApiError({ code: "not_found", status: 404, message: "late" }));
	await pending.catch(() => undefined);
	expect(client.getQueryData(keys.schedules.list())).toEqual({ items });
	expect(client.getQueryData(keys.watches())).toEqual(watches);
});

test("schedule.changed supersedes the initial placeholder read before its stale 200 arrives", async () => {
	const { client, open } = setup();
	let resolve!: (value: Schedule) => void;
	const pending = new Promise<Schedule>((done) => {
		resolve = done;
	});
	const gone = new ApiError({ code: "not_found", status: 404, message: "gone" });
	api.schedule.mockReset().mockReturnValueOnce(pending).mockRejectedValueOnce(gone);
	const { result } = open();
	expect(result.current.isPlaceholderData).toBe(true);
	expect(client.getQueryData(keys.schedules.detail(plan.id))).toBeUndefined();
	applyServerEvent(client, { type: "schedule.changed", schedule: plan, eventId: "event", at: plan.createdAt });
	resolve(plan);
	await waitFor(() => expect(result.current.isFetching).toBe(false));
	expect(result.current.data).toBeUndefined();
	expect(result.current.error).toBe(gone);
	expect(api.schedule).toHaveBeenCalledTimes(2);
	expect(client.getQueryData(keys.schedules.list())).toEqual({ items: [neighbor] });
	expect(client.getQueryData(keys.watches())).toEqual({ ...watches, schedules: [neighbor] });
});

test("a change supersedes both cold list reads but leaves another plan's initial detail running", async () => {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	let resolve!: () => void;
	const gate = new Promise<void>((done) => {
		resolve = done;
	});
	const schedules = vi
		.fn()
		.mockImplementationOnce(async () => {
			await gate;
			return { items };
		})
		.mockResolvedValue({ items: [neighbor] });
	const watchList = vi
		.fn()
		.mockImplementationOnce(async () => {
			await gate;
			return watches;
		})
		.mockResolvedValue({ ...watches, schedules: [neighbor] });
	const detail = vi.fn(async () => {
		await gate;
		return neighbor;
	});
	const observers = [
		new QueryObserver(client, { queryKey: keys.schedules.list(), queryFn: schedules }),
		new QueryObserver(client, { queryKey: keys.watches(), queryFn: watchList }),
		new QueryObserver(client, { queryKey: keys.schedules.detail(neighbor.id), queryFn: detail }),
	];
	const unsubscribe = observers.map((observer) => observer.subscribe(() => {}));
	try {
		applyServerEvent(client, { type: "schedule.changed", schedule: plan, eventId: "event", at: plan.createdAt });
		resolve();
		await waitFor(() => expect(client.isFetching()).toBe(0));
		expect(client.getQueryData(keys.watches())).toEqual({ ...watches, schedules: [neighbor] });
		expect(client.getQueryData(keys.schedules.list())).toEqual({ items: [neighbor] });
		expect(client.getQueryData(keys.schedules.detail(neighbor.id))).toEqual(neighbor);
		expect(detail).toHaveBeenCalledTimes(1);
	} finally {
		for (const stop of unsubscribe) stop();
	}
});
