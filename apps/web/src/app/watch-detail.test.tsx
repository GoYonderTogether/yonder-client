// @vitest-environment jsdom
import { onlineManager, QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ApiError, createMemoryStorage } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { GoalPanel } from "../pages/goal-panel.tsx";
import { SchedulePanel } from "../pages/schedule-panel.tsx";
import { AskMainBotProvider } from "./ask-main-bot.tsx";
import { useSideStack } from "./side-panel.tsx";
import { useDetailTabs } from "./use-detail-tabs.ts";

const storage = createMemoryStorage();
const goal = { id: "one", title: "Now", outcome: "Goal body", state: "active" };
const schedule = {
	id: "one",
	title: "Now",
	instruction: "Schedule body",
	kind: "daily",
	at: "10:00",
	timezone: "UTC",
	recentRuns: [],
	status: "active",
};
const goals = vi.fn(async () => ({ items: [goal] }));
const plan = vi.fn(async () => schedule);
const remove = vi.fn(async (_id: string) => {});
const onDeleted = vi.fn();
const denied = new ApiError({ code: "forbidden", message: "forbidden", status: 403 });
vi.mock("../pages/records/records-api.ts", () => ({
	useRecord: () => ({ isSuccess: false }),
	useRecordActions: () => ({ change: {} }),
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useData: () => ({ storage }),
	useWatches: () => ({ isSuccess: false }),
	useGoals: () => useQuery({ queryKey: ["goals"], queryFn: goals }),
	useSchedule: () =>
		useQuery({
			queryKey: ["schedule"],
			queryFn: plan,
			placeholderData: { ...schedule, title: "List version", instruction: "List body" },
		}),
	useSchedules: () => ({ data: { items: [] } }),
	useChangeGoal: () => ({ reset: vi.fn() }),
	useRemoveGoal: () => useMutation({ mutationFn: remove }),
	useScheduleActions: () => ({ remove: useMutation({ mutationFn: remove }) }),
}));

function Drawer({ account }: { account: string }) {
	const layers = useDetailTabs(true, account, "/tasks", false, undefined);
	const { side } = useSideStack({
		layers,
		personId: account,
		settings: false,
		readingComposer: false,
		currentConversation: undefined,
		history: null,
		defaultBot: undefined,
		contacts: undefined,
		recordingCover: false,
		onRecordingCollapse: async () => true,
		botStatusMode: "manual",
		onBotDeleted: vi.fn(),
		onLeftGroup: vi.fn(),
	});
	return (
		<>
			{["goal", "status-goal", "schedule", "status-schedule"].map((kind) => (
				<button
					type="button"
					key={kind}
					onClick={() =>
						layers.controls.open({
							key: `${kind}:one`,
							title: "Old reference",
							content: kind.endsWith("goal") ? (
								<GoalPanel goalId="one" onDeleted={onDeleted} />
							) : (
								<SchedulePanel scheduleId="one" onDeleted={onDeleted} />
							),
						})
					}
				>
					{kind}
				</button>
			))}
			{side.tabs.map((tab) => (
				<div key={tab.key} hidden={side.active !== tab.key}>
					{tab.pages.map((page) => (
						<div key={page.key}>
							<h1>{page.title}</h1>
							{page.content}
						</div>
					))}
				</div>
			))}
		</>
	);
}
function setup() {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
	client.setQueryData(["goals"], { items: [{ ...goal, title: "Cached", outcome: "Cached body" }] });
	const tree = (account: string) => (
		<MemoryRouter>
			<QueryClientProvider client={client}>
				<I18nextProvider i18n={createI18n("en")}>
					<AskMainBotProvider value={vi.fn()}>
						<Drawer account={account} />
					</AskMainBotProvider>
				</I18nextProvider>
			</QueryClientProvider>
		</MemoryRouter>
	);
	const view = render(tree("first"));
	return { client, switchAccount: () => view.rerender(tree("second")) };
}
function clickDelete() {
	fireEvent.click(screen.getByRole("button", { name: "More" }));
	fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
	return within(screen.getByRole("dialog"));
}
beforeEach(() => {
	goals.mockReset();
	plan.mockReset();
	remove.mockReset();
	onDeleted.mockReset();
});
test.each(["goal", "status-goal", "schedule", "status-schedule"])(
	"%s uses the verified name for the heading and confirmation",
	async (kind) => {
		const { client } = setup();
		fireEvent.click(screen.getByText(kind));
		for (const text of ["Old reference", "Cached", "Cached body", "List version", "List body"])
			expect(screen.queryByText(text)).toBeNull();
		expect(await screen.findByRole("heading", { name: "Now" })).toBeVisible();
		if (kind.endsWith("goal")) client.setQueryData(["goals"], { items: [{ ...goal, title: "Renamed" }] });
		else client.setQueryData(["schedule"], { ...schedule, title: "Renamed" });
		expect(await screen.findByRole("heading", { name: "Renamed" })).toBeVisible();
		const dialog = clickDelete();
		expect(dialog.getByText("Renamed")).toBeVisible();
		// The callback returns focus to the list. It must already be uncovered.
		onDeleted.mockImplementationOnce(() => screen.queryByRole("heading", { name: "Renamed" }));
		fireEvent.click(dialog.getByRole("button", { name: "Delete" }));
		await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
		expect(onDeleted).toHaveReturnedWith(null);
		expect(remove.mock.calls[0]?.[0]).toBe("one");
		expect(screen.queryByRole("heading")).toBeNull();
	},
);
test("an empty response can recover to a proposal without enabling destructive actions", async () => {
	goals.mockResolvedValueOnce({ items: [] }).mockResolvedValueOnce({ items: [{ ...goal, state: "proposed" }] });
	setup();
	fireEvent.click(screen.getByText("goal"));
	expect(await screen.findByText("Not found.")).toBeVisible();
	fireEvent.click(screen.getByText("Try again"));
	expect(await screen.findByText("Needs confirmation")).toBeVisible();
	expect(screen.queryByText("Goal body")).toBeNull();
	expect(screen.queryByRole("button", { name: "More" })).toBeNull();
});
test("access loss clears the live name and open dialog, switching accounts discards the detail", async () => {
	const { client, switchAccount } = setup();
	fireEvent.click(screen.getByText("schedule"));
	await screen.findByText("Schedule body");
	clickDelete();
	plan.mockRejectedValueOnce(denied);
	await client.invalidateQueries({ queryKey: ["schedule"] });
	expect(await screen.findByRole("alert")).toHaveTextContent("You do not have access");
	expect(screen.queryByText("Now")).toBeNull();
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(screen.queryByText("Schedule body")).toBeNull();
	switchAccount();
	expect(screen.queryByRole("heading")).toBeNull();
});
test("retry after rejected deletion never reveals a cached name or repeats deletion", async () => {
	remove.mockRejectedValueOnce(denied);
	setup();
	fireEvent.click(screen.getByText("goal"));
	await screen.findByText("Goal body");
	fireEvent.click(clickDelete().getByRole("button", { name: "Delete" }));
	await screen.findByRole("alert");
	let resolve!: (result: Awaited<ReturnType<typeof goals>>) => void;
	goals.mockReturnValueOnce(
		new Promise((done) => {
			resolve = done;
		}),
	);
	fireEvent.click(screen.getByText("Try again"));
	expect(screen.queryByText("Now")).toBeNull();
	expect(screen.queryByText("Goal body")).toBeNull();
	resolve({ items: [{ ...goal, title: "Later" }] });
	expect(await screen.findByText("Later")).toBeVisible();
	expect(remove).toHaveBeenCalledOnce();
});
test("a paused query can reconnect without exposing a stored goal", async () => {
	onlineManager.setOnline(false);
	try {
		setup();
		fireEvent.click(screen.getByText("goal"));
		expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load");
		expect(screen.queryByText("Cached")).toBeNull();
		onlineManager.setOnline(true);
		expect(await screen.findByText("Goal body")).toBeVisible();
	} finally {
		onlineManager.setOnline(true);
	}
});

test("an inactive page cannot close a new detail after deletion finishes", async () => {
	let finish!: () => void;
	remove.mockReturnValueOnce(
		new Promise<void>((done) => {
			finish = done;
		}),
	);
	const { client } = setup();
	fireEvent.click(screen.getByText("goal"));
	await screen.findByText("Goal body");
	fireEvent.click(clickDelete().getByRole("button", { name: "Delete" }));
	await waitFor(() => expect(remove).toHaveBeenCalledOnce());
	fireEvent.click(screen.getByText("schedule"));
	await screen.findByText("Schedule body");
	finish();
	await waitFor(() => expect(client.isMutating()).toBe(0));
	expect(screen.getByText("Schedule body")).toBeVisible();
	expect(screen.queryByText("Goal body")).toBeNull();
	expect(onDeleted).not.toHaveBeenCalled();
});
