// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ConnectorIntakeCard, ConnectorWatchItem, Conversation, ItemDetail, Message } from "@yonder/protocol";
import { ApiError, type useItemSession } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { FocusedMessages } from "./focused-messages.tsx";
import { ItemDetailPage } from "./items-detail.tsx";

vi.mock("./use-message-scroll.ts", () => ({ useMessageScroll: () => ({ bottom: null }) }));
vi.mock("./conversation-messages.tsx", () => ({ ConversationMessages: () => null }));

const state = vi.hoisted(() => ({
	item: undefined as ItemDetail | undefined,
	error: null as Error | null,
	watches: vi.fn(),
	status: vi.fn(),
	outward: vi.fn(),
	connections: vi.fn(),
	localDevice: vi.fn(),
	iphone: vi.fn(),
	photoAccess: vi.fn(),
	meeting: vi.fn(),
	cancel: vi.fn(),
	subtask: vi.fn(),
	split: vi.fn(),
}));
beforeEach(() => {
	state.status.mockReturnValue({ data: { items: [] }, older: [] });
	state.iphone.mockReturnValue(false);
	state.localDevice.mockReturnValue(null);
	state.watches.mockReturnValue({ isSuccess: true, data: { connectors: [] } });
	state.connections.mockReset().mockReturnValue({ isSuccess: true, data: { items: [] } });
});
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useWatches: state.watches,
	useBotStatus: state.status,
	useOutwardActions: state.outward,
	useDevices: () => ({ data: { items: [] } }),
	useMeeting: state.meeting,
	useMeetingActions: () => ({ retry: { isPending: false } }),
	useConnectors: state.connections,
	useItem: () => ({ data: state.item, error: state.error, isError: !!state.error }),
	useItemActions: () => ({
		cancel: { isPending: false, isError: false, reset: vi.fn(), mutate: state.cancel },
		split: { isPending: false, isError: false, reset: vi.fn(), mutate: state.split },
		subtask: { isPending: false, isError: false, reset: vi.fn(), mutate: state.subtask },
	}),
}));
vi.mock("../lib/ios-chat-attachments.ts", async (original) => ({
	...(await original<typeof import("../lib/ios-chat-attachments.ts")>()),
	isIphoneAttachmentHost: state.iphone,
	getIphonePhotoAccess: state.photoAccess,
}));
vi.mock("../lib/local-files.ts", async (original) => ({
	...(await original<typeof import("../lib/local-files.ts")>()),
	useLocalFilesContext: state.localDevice,
}));
vi.mock("./item-session-title.tsx", () => ({
	ItemSessionTitle: ({ title, canRename }: { title: string; canRename: boolean }) => (
		<span data-editable={canRename}>{title}</span>
	),
}));
vi.mock("./messages-page.tsx", () => ({
	ConversationPage: ({
		item,
	}: {
		item: {
			heading: React.ReactNode;
			intro: React.ReactNode;
			waiting?: { activity?: string };
		};
	}) => (
		<div data-testid="conversation">
			{item.heading}
			{item.intro}
			{item.waiting ? <div data-testid="task-waiting">{item.waiting.activity}</div> : null}
		</div>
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
const owned = {
	id: initial.conversationId,
	kind: "direct",
	members: [{ kind: "bot", memberId: initial.botMemberId }],
} as Conversation;
const session = { data: { conversation: owned } } as ReturnType<typeof useItemSession>;
function Focus({ id }: { id: string }) {
	return (
		<FocusedMessages
			focus={{
				id,
				item: state.item,
				messages: state.item?.relatedMessages ?? [],
				anchor: undefined,
				failed: !!state.error,
				retry: vi.fn(),
			}}
			conversation={owned}
			person={undefined}
			bot={undefined}
			contacts={undefined}
			disconnected={false}
		/>
	);
}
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

const liveSource = {
	conversation: true,
	subtask: false,
	schedule_run: false,
	meeting: false,
	visit: false,
} satisfies Record<ItemDetail["source"], boolean>;
const liveState = {
	running: true,
	waiting_user: false,
	paused: false,
	completed: false,
	failed: false,
	cancelled: false,
} satisfies Record<ItemDetail["state"], boolean>;
const liveCases = (Object.entries(liveSource) as [ItemDetail["source"], boolean][]).flatMap(([source, sourceLive]) =>
	(Object.entries(liveState) as [ItemDetail["state"], boolean][]).map(
		([itemState, stateLive]) => [source, itemState, sourceLive && stateLive] as const,
	),
);
test.each(liveCases)("live task bubble for %s in %s is %s", (source, itemState, expected) => {
	if (source === "meeting")
		state.meeting.mockReturnValue({ isPending: true, fetchStatus: "fetching", isFetching: true });
	state.item = {
		...initial,
		source,
		state: itemState,
		endedAt: null,
		failureReason: null,
		...(source === "conversation"
			? { activity: { currentLabel: "Reviewing", currentTool: null, lastError: null, at: initial.startedAt } }
			: {}),
	};
	const currentSession =
		source === "conversation"
			? session
			: ({ data: { conversation: { ...owned, id: "cnv_run" } } } as ReturnType<typeof useItemSession>);
	render(<MemoryRouter>{page(currentSession)}</MemoryRouter>);
	if (expected) {
		expect(screen.getByTestId("task-waiting")).toBeVisible();
	} else {
		expect(screen.queryByTestId("task-waiting")).toBeNull();
	}
});

test.each([
	["original session", session],
	[
		"paused run session",
		{ data: { conversation: { ...owned, id: "cnv_run" } }, isPaused: true } as ReturnType<typeof useItemSession>,
	],
])("running subtask with %s does not show task-waiting", (_label, currentSession) => {
	state.item = {
		...initial,
		source: "subtask",
		state: "running",
		endedAt: null,
		failureReason: null,
	};
	render(<MemoryRouter>{page(currentSession)}</MemoryRouter>);
	expect(screen.queryByTestId("task-waiting")).toBeNull();
});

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
	expect(screen.getByText("128 orders").closest("[data-run-sender]")).toHaveAttribute("data-run-sender", "other");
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
	expect(screen.getByText("Choose the refund month.")).toBeVisible();
	expect(screen.queryByText("internal seed")).toBeNull();
	expect(screen.queryByText("provider-private-diagnostic")).toBeNull();

	state.item = { ...state.item, result: null };
	view.rerender(page());
	expect(screen.getByText("Choose the refund month.")).toBeVisible();
	state.item = { ...state.item, result: "Choose the refund month." };
	view.rerender(page());
	expect(screen.getAllByText("Choose the refund month.")).toHaveLength(1);
	expect(screen.queryByText("Waiting for you")).toBeNull();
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

test("an unavailable Bot retains a historical outcome without exposing the wrong conversation", () => {
	state.item = { ...initial, state: "completed", failureReason: null, result: "The old report is still here." };
	const primary = { data: { conversation: { ...owned, id: "primary", isPrimary: true } } } as typeof session;
	render(page(primary));
	expect(screen.queryByTestId("conversation")).toBeNull();
	expect(screen.getByText("The old report is still here.")).toBeVisible();
	expect(screen.getByText(/original Bot is unavailable/)).toBeVisible();
	expect(screen.queryByText("internal seed")).toBeNull();
});

test("a visit routes approvals to the original owner card and shows their actual reply on their side", () => {
	const act = { mutate: vi.fn(), isPending: false };
	state.outward.mockReturnValue({ act });
	const request = {
		id: "request",
		state: "open" as const,
		expiresAt: "2027-01-02T00:00:00Z",
		owner: {
			visitConversationId: "visitor-chat",
			visitorName: "Alice",
			question: "Which day?",
			why: "Booking",
			priorReply: null,
		},
	};
	state.item = {
		...initial,
		source: "visit",
		conversationId: "main",
		state: "waiting_user",
		failureReason: null,
		outwardRequest: request,
	};
	const view = render(page(session));
	expect(state.outward).toHaveBeenCalledWith("main");
	expect(screen.getAllByText("Which day?")).toHaveLength(1);
	expect(screen.getByRole("button", { name: "Open visitor conversation" })).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "Approve request" }));
	expect(act.mutate).toHaveBeenCalledWith({ id: request.id, input: { action: "approve" } });
	view.rerender(page({ data: { conversation: { ...owned, id: "main", isPrimary: true } } } as typeof session));
	expect(screen.getByText("Which day?")).toBeVisible();
	expect(screen.queryByRole("button", { name: "Approve request" })).toBeNull();
	expect(screen.queryByTestId("conversation")).toBeNull();
	state.item = {
		...state.item,
		state: "completed",
		result: "Friday works.",
		outwardRequest: { ...request, state: "answered", decision: "reply" },
	};
	view.rerender(page(session));
	expect(screen.getByText("Friday works.").closest("[data-run-sender]")).toHaveAttribute("data-run-sender", "self");
	expect(screen.queryByText(initial.instruction ?? "")).toBeNull();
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
	"%s keeps files visible in chat while execution metadata stays private",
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
		expect(screen.queryByText("Checked receipts")).toBeNull();
		expect(screen.getByRole("link", { name: "orders.md" })).toBeVisible();
		expect(screen.queryByText("monthly ledger")).toBeNull();
		expect(screen.queryByRole("button", { name: "Detailed result" })).toBeNull();
		expect(screen.getByText("128 orders").tagName).toBe("STRONG");
		expect(screen.queryByText("monthly ledger")).toBeNull();
		expect(screen.queryByRole("button", { name: "Task instructions" })).toBeNull();
	},
);

test("subtasks surface a pending question and sanitized failure independently of folded text", () => {
	state.item = {
		...initial,
		source: "subtask",
		state: "waiting_user",
		waitingReason: "Which month?",
		failureReason: "subtask_budget_limit",
		result: "## Report\n\n- First row",
	};
	const view = render(page());
	expect(screen.getByText("Which month?")).toBeVisible();
	expect(screen.queryByRole("note")).toBeNull();
	expect(screen.getByText("First row")).toBeVisible();
	state.item = { ...initial, source: "subtask" };
	view.rerender(page());
	expect(screen.getByRole("note")).toBeVisible();
	expect(screen.queryByText("provider-private-diagnostic")).toBeNull();
	expect(screen.queryByText("internal seed")).toBeNull();
});

test("a recording cannot display a different Bot's session or reuse its original chat", () => {
	state.item = { ...initial, source: "meeting" };
	state.meeting.mockReturnValue({ isPending: true, fetchStatus: "fetching", isFetching: true });
	const view = render(<MemoryRouter>{page()}</MemoryRouter>);
	expect(screen.queryByTestId("conversation")).toBeNull();
	const wrong = { ...owned, id: "private", members: [{ kind: "bot", memberId: "fallback" }] };
	view.rerender(<MemoryRouter>{page({ data: { conversation: wrong } } as typeof session)}</MemoryRouter>);
	expect(screen.queryByTestId("conversation")).toBeNull();
	expect(screen.getByText(initial.title)).toHaveAttribute("data-editable", "false");
	view.rerender(
		<MemoryRouter>{page({ data: { conversation: { ...owned, id: "private" } } } as typeof session)}</MemoryRouter>,
	);
	expect(screen.getByTestId("conversation")).toBeVisible();
	expect(screen.getByText(initial.title)).toHaveAttribute("data-editable", "true");
});

const watch: ConnectorWatchItem = {
	connectorId: "apple-photos",
	sessionId: initial.id,
	deviceId: "phone",
	deviceName: "Intake phone",
	name: "Photos",
	status: "paused",
	online: false,
	lastCheckedAt: initial.startedAt,
	lastCheckOutcome: "no_change",
	lastCheckCount: 0,
};

function showImport() {
	state.item = {
		...initial,
		state: "paused",
		failureReason: null,
		title: "Import",
		pause: { reason: "device_unavailable", retryAt: initial.startedAt },
		progress: { unit: "rows", done: 60, percent: null, total: null },
	};
	state.watches.mockReturnValue({ isSuccess: true, data: { connectors: [watch] } });
	return render(<MemoryRouter initialEntries={["/tasks/cnv_task"]}>{page()}</MemoryRouter>);
}

test("a paused import reports rows read, never a guessed total, hidden instructions or a manual resume", () => {
	state.connections.mockReturnValue({
		isSuccess: true,
		data: {
			items: [
				{ connectorId: watch.connectorId, deviceId: "other", accessMode: "full" },
				{ connectorId: watch.connectorId, deviceId: watch.deviceId, accessMode: "limited", status: "offline" },
			],
		},
	});
	showImport();
	const intake = screen.getByRole("region", { name: "Automatic imports" });
	expect(intake).toHaveTextContent("Could not connect to Intake phone");
	expect(intake).toHaveTextContent("Device offline");
	expect(screen.getByRole("heading", { name: "Import paused" })).toBeVisible();
	expect(screen.queryByTestId("task-waiting")).toBeNull();
	expect(screen.getByText("Photo records read: 60").closest("[data-run-sender]")).toHaveAttribute(
		"data-run-sender",
		"self",
	);
	expect(screen.getByText("Import paused").closest("[data-run-sender]")).toHaveAttribute("data-run-sender", "other");
	fireEvent.click(screen.getByText("Import history"));
	expect(intake).not.toHaveTextContent("Selected photos only");
	expect(intake).toHaveTextContent("Photo records read: 60");
	expect(intake.querySelector(".interaction-card-title")).toHaveTextContent(/Apple Photos/i);
	expect(intake.querySelector(".interaction-card-detail")).toHaveTextContent("Photo records read: 60");
	expect(intake).toHaveTextContent("No changes");
	expect(intake).toHaveTextContent("Scheduled retry");
	expect(intake).not.toHaveTextContent(/Total|%|saved|internal seed|device_unavailable|Full access/);
	expect(screen.getByRole("link", { name: "Manage connectors" })).toHaveAttribute("href", "/me/connectors");
	expect(screen.queryByRole("button", { name: "Item actions" })).toBeNull();
});

test("a denied watch cannot keep displaying a cached device, and an ordinary conversation needs no grant query", () => {
	const view = showImport();
	expect(screen.getAllByRole("button", { name: /Intake phone/ })).toHaveLength(2);
	expect(screen.queryByRole("link", { name: "Manage connectors" })).toBeNull();
	state.connections.mockClear();
	state.watches.mockReturnValue({ isSuccess: false, isError: true, data: { connectors: [watch] } });
	view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	expect(screen.queryByText(/Intake phone/)).toBeNull();
	expect(screen.getByText("Source details unavailable")).toBeVisible();
	expect(screen.getByText("Records read: 60")).toBeVisible();
	expect(state.connections).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));
	state.item = initial;
	state.connections.mockClear();
	state.watches.mockReturnValue({ isSuccess: true, data: { connectors: [{ ...watch, sessionId: "other" }] } });
	view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	expect(screen.queryByRole("region", { name: "Automatic imports" })).toBeNull();
	expect(state.connections).not.toHaveBeenCalled();
});

test("an import can show a public current label without exposing the raw tool or failure", () => {
	const view = showImport();
	state.item = {
		...initial,
		state: "running",
		endedAt: null,
		failureReason: null,
		activity: {
			currentLabel: "Reading the last page",
			currentTool: "internal_tool",
			lastError: "internal_trace",
			at: initial.startedAt,
		},
	};
	view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	expect(screen.getByText("Reading the last page")).toBeVisible();
	expect(screen.getByTestId("task-waiting")).toHaveTextContent("Reading the last page");
	expect(screen.queryByText("Import in progress")).toBeNull();
	expect(screen.queryByText(/internal_tool|internal_trace|internal seed/)).toBeNull();
});

test("access scope requires a live matching grant, and session denial removes the whole intake", () => {
	const grant = { connectorId: watch.connectorId, deviceId: watch.deviceId, accessMode: "limited", status: "online" };
	state.connections.mockReturnValue({ isSuccess: true, data: { items: [grant] } });
	const view = showImport();
	state.watches.mockReturnValue({ isSuccess: true, data: { connectors: [{ ...watch, online: true }] } });
	view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	expect(screen.getByText("Selected photos only")).toBeVisible();
	state.connections.mockReturnValue({
		isSuccess: true,
		data: { items: [{ ...grant, accessMode: "full", status: "offline" }] },
	});
	view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	expect(screen.queryByText(/Selected photos only|Full access/)).toBeNull();
	const error = new ApiError({ status: 403, code: "forbidden", message: "denied" });
	view.rerender(<MemoryRouter>{page({ ...session, error, isError: true } as typeof session)}</MemoryRouter>);
	expect(screen.queryByText(/Intake phone|Records read/)).toBeNull();
});

test("a checkpoint without a watch keeps the task controls and requires a matching session", () => {
	const view = showImport();
	state.watches.mockReturnValue({ isSuccess: true, data: { connectors: [] } });
	state.item = { ...initial, state: "paused", pause: { reason: "device_unavailable", retryAt: null }, pausable: true };
	view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	expect(screen.getByText("Source details unavailable")).toBeVisible();
	expect(screen.queryByRole("button", { name: "Item actions" })).toBeNull();
	state.item = {
		...initial,
		state: "running",
		progress: { unit: "rows", done: 3, total: null, percent: null },
		cancellable: true,
	};
	view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	expect(screen.getByText("Records read: 3")).toBeVisible();
	expect(screen.getByRole("button", { name: "Item actions" })).toBeVisible();
	state.item = { ...state.item, conversationId: "other" };
	view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	expect(screen.queryByRole("region", { name: "Automatic imports" })).toBeNull();
});

test("the first import range is scoped to the original device and connector, independent of current access", () => {
	const view = showImport();
	expect(screen.getByText("Initial range unknown")).toBeVisible();
	const card: ConnectorIntakeCard = {
		connectorId: watch.connectorId,
		deviceId: "phone",
		name: "Photos",
		deviceName: "Original name",
		window: { pastDays: 90, futureDays: 0 },
	};
	function setCard(connectorIntake: ConnectorIntakeCard) {
		state.item = { ...initial, state: "running", connectorIntake };
		view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	}
	setCard(card);
	expect(screen.getByText("past 90 days")).toBeVisible();
	expect(screen.queryByText(/Original name|Full access|next 0 days/)).toBeNull();
	setCard({ ...card, window: { pastDays: 0, futureDays: 0 } });
	expect(screen.getByText("0 days back, 0 days ahead")).toBeVisible();
	setCard({ ...card, deviceId: "other" });
	expect(screen.getByText("Initial range unknown")).toBeVisible();
	setCard({ ...card, connectorId: "other" });
	expect(screen.getByText("Initial range unknown")).toBeVisible();
});

test("only the original photo task with a live grant on this device can mount a preview", async () => {
	const view = showImport();
	const grant = {
		id: "connection",
		revision: 1,
		connectorId: watch.connectorId,
		deviceId: "phone",
		currentDevice: true,
		accessMode: "full",
		status: "online",
	};
	const card = {
		connectorId: watch.connectorId,
		deviceId: "phone",
		deviceName: "Phone",
		name: "Photos",
		window: { pastDays: 90, futureDays: 0 },
	};
	const legacy: ItemDetail = { ...initial, state: "running", connectorIntake: card };
	const task: ItemDetail = { ...legacy, photoPreviewAvailable: true };
	function show(item: ItemDetail, connection = grant) {
		state.item = item;
		state.connections.mockReturnValue({ isSuccess: true, data: { items: [connection] } });
		state.watches.mockReturnValue({
			isSuccess: true,
			data: { connectors: [{ ...watch, online: true, connectorId: connection.connectorId }] },
		});
		view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
		return screen.queryByRole("button", { name: "Preview photos from the latest batch" });
	}
	state.localDevice.mockReturnValue({ deviceId: "phone" });
	expect(show(task)).toBeNull();
	expect(screen.getByText("Full access granted")).toBeVisible();
	state.iphone.mockReturnValue(true);
	state.photoAccess.mockResolvedValue("full");
	expect(show(legacy)).toBeNull();
	expect(show({ ...task, photoPreviewAvailable: false })).toBeNull();
	expect(state.photoAccess).not.toHaveBeenCalled();
	show(task);
	expect(await screen.findByRole("button", { name: "Preview photos from the latest batch" })).toBeVisible();
	expect(screen.queryByText("Full access granted")).toBeNull();
	state.photoAccess.mockResolvedValue("denied");
	await act(async () => {
		window.dispatchEvent(new Event("yonder-ios-photo-library-change"));
	});
	expect(screen.queryByRole("button", { name: "Preview photos from the latest batch" })).toBeNull();
	expect(screen.queryByText("Full access granted")).toBeNull();
	await act(async () => {
		show(task, { ...grant, accessMode: "limited" });
	});
	expect(screen.queryByText("Selected photos only")).toBeNull();
	state.photoAccess.mockResolvedValue("full");
	state.localDevice.mockReturnValue({ deviceId: "other" });
	expect(show(task)).toBeNull();
	state.localDevice.mockReturnValue({ deviceId: "phone" });
	expect(show(task, { ...grant, status: "offline" })).toBeNull();
	expect(show(task, { ...grant, deviceId: "other" })).toBeNull();
	expect(show({ ...task, connectorIntake: { ...card, deviceId: "other" } })).toBeNull();
	expect(show({ ...task, conversationId: "other" })).toBeNull();
	expect(show(initial)).toBeNull();
	expect(show({ ...task, pause: { reason: "connector_permission_denied", retryAt: null } })).toBeNull();
	expect(
		show(
			{ ...task, connectorIntake: { ...card, connectorId: "apple-notes" } },
			{ ...grant, connectorId: "apple-notes" },
		),
	).toBeNull();
});

test("an active session and an empty check cannot promise device readiness, a retry or new photos", () => {
	const view = showImport();
	state.watches.mockReturnValue({
		isSuccess: true,
		data: { connectors: [{ ...watch, online: true, lastCheckOutcome: "enqueued", lastCheckCount: 0 }] },
	});
	view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	expect(screen.getByRole("heading", { name: "Import paused" })).toBeVisible();
	expect(screen.getByText("Photo records read: 60")).toBeVisible();
	expect(screen.queryByText(/Device online|New content found|Resume|Preview photos/)).toBeNull();
	expect(screen.getByText(/Scheduled retry/)).not.toBeVisible();
	fireEvent.click(screen.getByText("Import history"));
	expect(screen.getByText(/Scheduled retry/)).toBeVisible();
	expect(screen.getByText(/Last checked/)).toBeVisible();
	expect(screen.getByText(/Started/)).toBeVisible();
});

const record = {
	id: initial.id,
	title: initial.title,
	brief: "The team approved the scope.",
	status: "completed",
	summary: "The launch is on Friday.",
	transcript: "Private raw transcript.",
	audioRetained: false,
	segments: [],
	batches: [],
	photos: [],
};
function showMeeting() {
	state.item = {
		...initial,
		source: "meeting",
		conversationId: "source",
		state: "completed",
		result: record.transcript,
		failureReason: null,
	};
	return render(<MemoryRouter>{page()}</MemoryRouter>);
}
test("a verified recording shows its short note once without the raw item result or playback", () => {
	const query = { data: record, isFetchedAfterMount: true, isSuccess: true, fetchStatus: "idle" };
	state.meeting.mockReturnValue(query);
	const view = showMeeting();
	expect(screen.getByText(record.brief)).toBeVisible();
	expect(screen.queryByText(record.transcript)).toBeNull();
	expect(screen.queryByText(record.summary)).toBeNull();
	expect(screen.getAllByText(record.title)).toHaveLength(1);
	expect(screen.queryByRole("button", { name: /play/i })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Show more" }));
	expect(screen.getByText(record.summary)).toBeVisible();
	expect(screen.queryByText(record.brief)).toBeNull();
	expect(screen.queryByRole("dialog")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Show less" }));
	expect(screen.getByText(record.brief)).toBeVisible();
	expect(screen.queryByText(record.summary)).toBeNull();
	state.meeting.mockReturnValue({ ...query, data: { ...record, brief: null } });
	view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	expect(screen.getByText(record.summary)).toBeVisible();
	state.meeting.mockReturnValue({ ...query, data: { ...record, brief: null, summary: record.transcript } });
	view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	expect(screen.queryByText(record.transcript)).toBeNull();
});

test("the chat shows a complete verified report without a brief and never promotes an unfinished or raw transcript", () => {
	const summary =
		"## Launch decision\n\nThe team will ship the revised login screen on Friday after testing the offline flow and low-memory devices.";
	const data = { ...record, brief: null, summary };
	const query = { data, isFetchedAfterMount: true, isSuccess: true, fetchStatus: "idle" };
	state.meeting.mockReturnValue(query);
	const view = showMeeting();
	expect(screen.getByRole("heading", { name: "Launch decision" })).toBeVisible();
	expect(screen.getByText(/low-memory devices/)).toBeVisible();
	expect(screen.queryByText(record.transcript)).toBeNull();
	for (const change of [
		{ status: "summarizing" },
		{ summary: `  ${record.transcript}\n`, brief: record.transcript },
		{ id: "different" },
	]) {
		state.meeting.mockReturnValue({ ...query, data: { ...data, ...change } });
		view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
		expect(screen.queryByText(/low-memory devices/)).toBeNull();
		expect(screen.queryByText(record.transcript)).toBeNull();
	}
	state.meeting.mockReturnValue({ ...query, data: { ...record, brief: record.summary } });
	view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	expect(screen.getAllByText(record.summary)).toHaveLength(1);
	expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});

test.each([401, 403, 404])("a recording access error %s hides previously visible notes and links", (status) => {
	const query = { data: record, isFetchedAfterMount: true, isSuccess: true, fetchStatus: "idle" };
	state.meeting.mockReturnValue(query);
	const view = showMeeting();
	fireEvent.click(screen.getByRole("button", { name: "Show more" }));
	expect(screen.getByText(record.summary)).toBeVisible();
	const error = new ApiError({ status, code: "forbidden", message: "denied" });
	state.meeting.mockReturnValue({ ...query, error, isError: true, isSuccess: false });
	view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	expect(screen.queryByText(record.brief)).toBeNull();
	expect(screen.queryByText(record.summary)).toBeNull();
	expect(screen.queryByText(record.transcript)).toBeNull();
	expect(screen.queryByRole("button", { name: /Open recording notes/ })).toBeNull();
	expect(screen.getByRole("alert")).toBeVisible();
	state.meeting.mockClear();
	view.rerender(<MemoryRouter>{page({ ...session, error, isError: true } as typeof session)}</MemoryRouter>);
	expect(state.meeting).not.toHaveBeenCalled();
});

test.each(["paused", "idle"])(
	"a cached but unverified %s recording offers a retry instead of loading forever",
	(fetchStatus) => {
		const refetch = vi.fn();
		const query = { data: record, isFetchedAfterMount: false, fetchStatus, isSuccess: true, refetch };
		state.meeting.mockReturnValue(query);
		const view = showMeeting();
		expect(screen.queryByText(record.brief)).toBeNull();
		expect(screen.getByRole("alert")).toBeVisible();
		fireEvent.click(screen.getByRole("button"));
		expect(refetch).toHaveBeenCalledTimes(1);
		state.meeting.mockReturnValue({ ...query, fetchStatus: "fetching" });
		view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
		expect(screen.getByRole("status")).toBeVisible();
		state.meeting.mockReturnValue({ ...query, isFetchedAfterMount: true, data: { ...record, id: "different" } });
		view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
		expect(screen.queryByText(record.brief)).toBeNull();
		expect(screen.getByRole("alert")).toBeVisible();
		state.meeting.mockReturnValue({ ...query, isFetchedAfterMount: true, fetchStatus: "idle" });
		view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
		expect(screen.getByText(record.brief)).toBeVisible();
	},
);

test("an import hands off one live activity, then replaces it with a pause or an independent result", () => {
	const view = showImport();
	const running: ItemDetail = {
		...initial,
		state: "running",
		endedAt: null,
		failureReason: null,
		progress: { unit: "rows", done: 60, total: null, percent: null },
	};
	const update = (item: ItemDetail) => {
		state.item = item;
		view.rerender(<MemoryRouter>{page()}</MemoryRouter>);
	};
	update(running);
	expect(screen.getByTestId("task-waiting")).toHaveTextContent("Import in progress");
	expect(screen.getAllByText("Photo records read: 60")).toHaveLength(1);
	expect(screen.queryByRole("heading", { name: "Import in progress" })).toBeNull();
	update({ ...running, state: "paused", pause: { reason: "device_unavailable", retryAt: null } });
	expect(screen.queryByTestId("task-waiting")).toBeNull();
	expect(screen.getByRole("heading", { name: "Import paused" })).toBeVisible();
	update({ ...running, state: "completed", resultDisplay: "standalone", result: "The selected batch is complete." });
	expect(screen.queryByTestId("task-waiting")).toBeNull();
	expect(screen.queryByText("Import complete")).toBeNull();
	expect(screen.getByText("The selected batch is complete.").closest("[data-run-sender]")).toHaveAttribute(
		"data-run-sender",
		"other",
	);
});

test("a running conversation without public activity does not invent a pending reply", () => {
	state.item = {
		...initial,
		state: "running",
		endedAt: null,
		failureReason: null,
		activity: {
			currentTool: "internal_tool",
			currentLabel: "raw_tool()",
			lastError: "internal_error",
			at: initial.startedAt,
		},
	};
	render(page());
	expect(screen.queryByTestId("task-waiting")).toBeNull();
	expect(screen.queryByText(/internal_tool|raw_tool|internal_error/)).toBeNull();
});

test("focused progress shows the standalone report unless a message or the summary already carries it", () => {
	const result = "The first count excluded archived records. ".repeat(8).trim();
	state.item = {
		...initial,
		source: "subtask",
		state: "completed",
		failureReason: null,
		result,
		relatedMessages: [],
	};
	const focus = () => (
		<MemoryRouter>
			<I18nextProvider i18n={createI18n("en")}>
				<Focus id={initial.id} />
			</I18nextProvider>
		</MemoryRouter>
	);
	const report = state.item;
	state.item = { ...report, id: "older", state: "waiting_user" };
	const view = render(focus());
	expect(screen.queryByText(/The first count/)).toBeNull();
	state.item = { ...report, state: "waiting_user" };
	view.rerender(focus());
	expect(screen.getByText(/The first count/)).toBeVisible();
	state.item = report;
	view.rerender(focus());
	const details = { name: "Detailed result" };
	expect(screen.getByText(/The first count/)).toBeVisible();
	expect(screen.queryByRole("link", { name: "Open full task" })).toBeNull();
	expect(screen.queryByRole("button", details)).toBeNull();

	state.item = {
		...report,
		latestSummary: "Review complete",
		relatedMessages: [{ id: "reply", body: "I will check." } as Message],
	};
	view.rerender(focus());
	expect(screen.getByText(/The first count/)).toBeVisible();
	expect(screen.queryByRole("button", details)).toBeNull();

	state.item = { ...report, result: "All records were verified." };
	view.rerender(focus());
	expect(screen.getByText(/All records were verified/)).toBeVisible();
	expect(screen.queryByRole("button", details)).toBeNull();
	state.item = { ...report, relatedMessages: [{ id: "reply", body: report.result } as Message] };
	view.rerender(focus());
	expect(screen.queryByRole("button", details)).toBeNull();

	expect(screen.queryByText(/The first count/)).toBeNull();
	state.item = { ...report, botMemberId: "other" };
	view.rerender(focus());
	expect(screen.queryByText(/The first count/)).toBeNull();
	state.item = { ...report, state: "running" };
	view.rerender(focus());
	expect(screen.queryByText(/The first count/)).toBeNull();
	state.item = { ...report, source: "schedule_run" };
	view.rerender(focus());
	expect(screen.queryByRole("button", details)).toBeNull();
	expect(screen.getByText(/The first count/)).toBeVisible();
	state.error = new ApiError({ status: 403, code: "forbidden", message: "denied" });
	view.rerender(focus());
	expect(screen.queryByRole("button", details)).toBeNull();
	expect(screen.queryByText(/The first count/)).toBeNull();
	state.error = null;
});

test("focused execution uses source capabilities independently from a local completion mark", () => {
	const focus = () => (
		<MemoryRouter>
			<I18nextProvider i18n={createI18n("en")}>
				<Focus id={initial.id} />
			</I18nextProvider>
		</MemoryRouter>
	);
	state.item = { ...initial, source: "subtask", state: "running", failureReason: null, endedAt: null };
	const view = render(focus());
	expect(screen.queryByRole("button", { name: "Item actions" })).toBeNull();
	state.item = { ...state.item, pausable: true, cancellable: true };
	view.rerender(focus());
	const select = (name: string) => {
		fireEvent.click(screen.getByRole("button", { name: "Item actions" }));
		fireEvent.click(screen.getByRole("menuitem", { name }));
	};
	select("Pause this item");
	expect(state.subtask).toHaveBeenCalledWith({ id: initial.id, action: "pause" });
	state.item = { ...state.item, state: "paused" };
	view.rerender(focus());
	select("Resume this item");
	expect(state.subtask).toHaveBeenCalledWith({ id: initial.id, action: "resume" });
	state.item = { ...state.item, state: "running" };
	view.rerender(focus());
	select("Stop this item");
	expect(state.cancel).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Stop this item" }));
	expect(state.cancel).toHaveBeenCalledWith(initial.id);
});

test("related work opens the exact earlier chat with its own state and preserves unrelated navigation", () => {
	const latest = {
		...initial,
		source: "subtask" as const,
		state: "completed" as const,
		groupId: "group",
		progressMarkdown: "**Done**",
		failureReason: null,
	};
	const prior = { ...latest, id: "prior", title: "Previous report", state: "waiting_user" as const };
	state.item = latest;
	state.status.mockReturnValue({
		data: { items: [latest, { ...prior, id: "other", botMemberId: "different", title: "Foreign" }] },
		older: [{ items: [prior, { ...prior, id: "filed", archived: true, title: "Filed" }] }],
	});
	render(
		<MemoryRouter initialEntries={["/ai?lang=en&activity=items&focus=cnv_task#anchor"]}>
			<I18nextProvider i18n={createI18n("en")}>
				<Focus id={latest.id} />
			</I18nextProvider>
		</MemoryRouter>,
	);
	expect(screen.getByRole("link", { name: /Previous report.*Needs your reply/ })).toHaveAttribute(
		"href",
		"/ai?lang=en&activity=items&focus=prior#anchor",
	);
	expect(screen.queryByText(/Foreign|Filed/)).toBeNull();
	expect(screen.getByText("Done").tagName).toBe("STRONG");
});

test("a finished run preserves technical evidence under its original report", () => {
	state.item = {
		...initial,
		source: "subtask",
		state: "completed",
		failureReason: null,
		latestSummary: "Two checks still fail.",
		result: "See /Users/test/logs for run 1a53f099-fe37-42d8-ad21-e71daeaf25ba.",
	};
	render(
		<MemoryRouter>
			<I18nextProvider i18n={createI18n("en")}>
				<Focus id={initial.id} />
			</I18nextProvider>
		</MemoryRouter>,
	);
	expect(screen.getByText("This run ended")).toBeVisible();
	expect(screen.getByText(/Two checks/)).toBeVisible();
	expect(screen.queryByText(/Users|1a53f099/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Detailed result" }));
	expect(screen.getByText(/1a53f099/)).toBeVisible();
});

test("full run history and split target come from detail, independent of status pagination", () => {
	const current = {
		...initial,
		source: "subtask" as const,
		state: "waiting_user" as const,
		failureReason: null,
		waitingReason: "Choose a folder",
	};
	const root = { ...current, id: "original", title: "Initial check", state: "completed" as const };
	state.item = { ...current, executionId: current.id, groupId: root.id, executions: [root, current] };
	render(
		<MemoryRouter>
			<I18nextProvider i18n={createI18n("en")}>
				<Focus id={current.id} />
			</I18nextProvider>
		</MemoryRouter>,
	);
	expect(screen.getByRole("link", { name: /Initial check.*This run ended/ })).toHaveAttribute(
		"href",
		"/?focus=original",
	);
	expect(screen.getByText(/Choose a folder/)).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "Item actions" }));
	fireEvent.click(screen.getByRole("menuitem", { name: "Move this run to its own item" }));
	expect(state.split).toHaveBeenCalledWith({ id: root.id, executionId: current.id });
});

test("the overview includes the first execution and never sends a control to its ID", () => {
	const root = {
		...initial,
		source: "subtask" as const,
		state: "completed" as const,
		title: "Early result",
		failureReason: null,
	};
	const next = {
		...root,
		id: "pending",
		title: "Second review",
		state: "waiting_user" as const,
		waitingReason: "Which folder?",
		cancellable: true,
	};
	state.item = {
		...next,
		id: root.id,
		title: "Whole item",
		executionId: next.id,
		groupId: root.id,
		executions: [root, next],
		progressMarkdown: "**Two more checks**",
	};
	render(
		<MemoryRouter initialEntries={["/ai?focus=cnv_task&overview=cnv_task"]}>
			<I18nextProvider i18n={createI18n("en")}>
				<Focus id={root.id} />
			</I18nextProvider>
		</MemoryRouter>,
	);
	expect(screen.getByText("Whole item")).toBeVisible();
	expect(screen.getByText("Two more checks")).toBeVisible();
	expect(screen.getByRole("link", { name: /Early result/ })).toHaveAttribute("href", "/ai?focus=cnv_task");
	expect(screen.getByRole("link", { name: /Second review/ })).toHaveAttribute("href", "/ai?focus=pending");
	expect(screen.queryByRole("button", { name: "Item actions" })).toBeNull();
});
