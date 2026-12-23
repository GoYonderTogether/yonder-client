// @vitest-environment jsdom
import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { Conversation, ItemDetail } from "@yonder/protocol";
import { ApiError, type useItemSession } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { type SidePage, SidePanelProvider } from "@yonder/ui-shell";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { expect, test, vi } from "vitest";
import { ItemDetailPage } from "./items-detail.tsx";
import { useOpenTaskDetail } from "./task-detail.tsx";

const state = vi.hoisted(() => ({ item: undefined as ItemDetail | undefined, error: null as Error | null }));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useItem: () => ({ data: state.item, error: state.error, isError: !!state.error }),
	useItemActions: () => ({
		cancel: { isPending: false, isError: false },
		subtask: { isPending: false, isError: false },
	}),
}));
vi.mock("./item-session-title.tsx", () => ({
	ItemSessionTitle: ({ title, canRename }: { title: string; canRename: boolean }) => (
		<span data-editable={canRename}>{title}</span>
	),
}));
vi.mock("./messages-page.tsx", () => ({
	ConversationPage: ({ item }: { item: { intro: React.ReactNode } }) => (
		<div data-testid="conversation">{item.intro}</div>
	),
}));

const initial: ItemDetail = {
	id: "cnv_task",
	source: "conversation",
	title: "Apple Calendar",
	state: "failed",
	botMemberId: "bot_fixture",
	conversationId: "cnv_task",
	startedAt: "2026-11-24T00:00:00Z",
	endedAt: "2026-11-24T00:01:00Z",
	failureReason: "provider-private-diagnostic",
	result: null,
	instruction: "internal seed",
	steps: [],
	cancellable: false,
	pausable: false,
};
const session = { data: { conversation: { id: initial.conversationId } as Conversation } } as ReturnType<
	typeof useItemSession
>;
const page = (currentSession = session) => (
	<I18nextProvider i18n={createI18n("en")}>
		<ItemDetailPage
			itemId={initial.id}
			session={currentSession}
			disconnected={false}
			readActive
			onOpenConversation={vi.fn()}
		/>
	</I18nextProvider>
);

test("an empty failed conversation task shows only a sanitized reason, not the internal task seed", () => {
	state.item = initial;
	const view = render(page());
	expect(screen.getByRole("note").textContent).toBe("No reply this time");
	expect(screen.queryByText("provider-private-diagnostic")).toBeNull();
	expect(screen.queryByText("internal seed")).toBeNull();

	state.item = { ...initial, state: "running", failureReason: null };
	view.rerender(page());
	expect(screen.queryByRole("note")).toBeNull();
});

test("a task hand-in appears independently of chat and updates when the task finishes", () => {
	state.item = { ...initial, state: "running", failureReason: null };
	const view = render(page());
	expect(screen.queryByText("Task result")).toBeNull();

	state.item = { ...state.item, state: "completed", resultDisplay: "standalone", result: "Verified **128 orders**." };
	view.rerender(page());
	expect(screen.getByRole("heading", { name: "Task result" })).toBeVisible();
	expect(screen.getByText("128 orders").tagName).toBe("STRONG");
	expect(screen.queryByText("internal seed")).toBeNull();

	// A regular chat or a legacy hand-in already has its own messages.
	state.item = { ...initial, state: "completed", failureReason: null, result: "Verified **128 orders**." };
	view.rerender(page());
	expect(screen.queryByText("128 orders")).toBeNull();
});

test("a pending decision shows the work and never exposes the internal reason or seed", () => {
	state.item = {
		...initial,
		state: "waiting_user",
		resultDisplay: "standalone",
		result: "The two totals differ by 1,700.",
		waitingReason: "Choose the refund month.",
	};
	const view = render(page());
	expect(screen.getByRole("heading", { name: "Needs your reply" })).toBeVisible();
	expect(screen.getByText("The two totals differ by 1,700.")).toBeVisible();
	expect(screen.queryByText("internal seed")).toBeNull();
	expect(screen.queryByText("provider-private-diagnostic")).toBeNull();

	state.item = { ...state.item, result: null };
	view.rerender(page());
	expect(screen.getByText("Choose the refund month.")).toBeVisible();
});

test("an access denial hides a cached task while a network error preserves it", () => {
	state.item = { ...initial, state: "completed", resultDisplay: "standalone", result: "Previous result" };
	state.error = new Error("offline");
	const view = render(page());
	expect(screen.getByText("Previous result")).toBeVisible();
	state.error = new ApiError({ status: 403, code: "forbidden", message: "denied" });
	view.rerender(page());
	state.error = null;
	expect(screen.queryByText("Previous result")).toBeNull();
	expect(screen.queryByText(initial.title)).toBeNull();
	expect(screen.getByRole("button")).toBeVisible();
});

test("an inaccessible session cannot supply its cached conversation or rename permission", () => {
	state.item = initial;
	const view = render(page());
	expect(screen.getByTestId("conversation")).toBeVisible();
	const error = new ApiError({ status: 403, code: "forbidden", message: "denied" });
	view.rerender(page({ ...session, error, isError: true } as typeof session));
	expect(screen.queryByTestId("conversation")).toBeNull();
	expect(screen.getByText(initial.title)).toHaveAttribute("data-editable", "false");
	expect(screen.getByRole("button")).toBeVisible();
});

test.each(["subtask", "schedule_run"] as const)(
	"%s keeps files and progress visible while long text is closed",
	(source) => {
		state.item = {
			...initial,
			source,
			state: "completed",
			failureReason: null,
			instruction: "Read the **monthly ledger**.",
			result: "## Reconciliation\n\n- Verified **128 orders**.",
			files: ["reports/orders.md"],
			steps: [{ kind: "progress", at: initial.startedAt, detail: { label: "Checked receipts" } }],
		};
		render(<MemoryRouter>{page()}</MemoryRouter>);
		expect(screen.getByText("Checked receipts")).toBeVisible();
		expect(screen.getByRole("link", { name: "orders.md" })).toBeVisible();
		expect(screen.queryByText("monthly ledger")).toBeNull();
		expect(screen.queryByText("128 orders")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Detailed result" }));
		expect(screen.getByText("128 orders").tagName).toBe("STRONG");
		expect(screen.queryByText("monthly ledger")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Task instructions" }));
		expect(screen.getByText("monthly ledger").tagName).toBe("STRONG");
	},
);

test("subtasks surface a pending question and sanitized failure independently of folded text", () => {
	state.item = {
		...initial,
		source: "subtask",
		state: "waiting_user",
		waitingReason: "Which month?",
		failureReason: null,
		result: "## Report\n\n- First row",
	};
	const view = render(page());
	expect(screen.getByText("Which month?")).toBeVisible();
	expect(screen.queryByText("First row")).toBeNull();
	state.item = { ...initial, source: "subtask" };
	view.rerender(page());
	expect(screen.getByRole("note")).toBeVisible();
	expect(screen.queryByText("provider-private-diagnostic")).toBeNull();
	expect(screen.queryByText("internal seed")).toBeNull();
});

test("a task preview opens with folded text, its original navigation link and the latest progress", () => {
	state.item = {
		...initial,
		source: "subtask",
		state: "running",
		failureReason: null,
		endedAt: null,
		result: "## Report\n\n- Draft row",
		steps: [{ kind: "progress", at: initial.startedAt, detail: { label: "Checked receipts" } }],
	};
	const open = vi.fn<(page: SidePage) => void>();
	const side = { open, close: vi.fn(), push: vi.fn(), back: vi.fn() };
	const { result } = renderHook(useOpenTaskDetail, {
		wrapper: ({ children }) => <SidePanelProvider value={side}>{children}</SidePanelProvider>,
	});
	result.current(initial.id, initial.title);
	render(
		<MemoryRouter>
			<I18nextProvider i18n={createI18n("en")}>{open.mock.lastCall?.[0].content}</I18nextProvider>
		</MemoryRouter>,
	);
	expect(screen.getByText("Checked receipts")).toBeVisible();
	expect(screen.queryByText("Draft row")).toBeNull();
	expect(screen.queryByText("internal seed")).toBeNull();
	expect(screen.getByRole("link", { name: "Open full task" })).toHaveAttribute("href", "/tasks/cnv_task");
});
