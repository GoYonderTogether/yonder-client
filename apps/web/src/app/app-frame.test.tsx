// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ApiError } from "@yonder/api-client";
import * as data from "@yonder/ui-data";
import type { AppShellProps } from "@yonder/ui-shell";
import { useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { AppFrame } from "./app-frame.tsx";
import { useRegisterRecordComposer } from "./record-dock.tsx";

// The account's live scene is read over the network; these frame tests have no recording in progress.
vi.mock("../features/meetings/meeting-live-scene.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("../features/meetings/meeting-live-scene.ts")>()),
	useMeetingLiveScene: () => null,
}));

const { queryClient, capturedShell } = vi.hoisted(() => ({
	queryClient: {
		invalidateQueries: vi.fn(),
		getQueryData: () => undefined,
		setQueryData: () => undefined,
		getQueryState: () => undefined,
		getQueryCache: () => ({ subscribe: () => () => {} }),
	},
	capturedShell: {
		back: undefined as AppShellProps["onBack"] | undefined,
		onModeChange: undefined as AppShellProps["onModeChange"],
		detailOpen: undefined as boolean | undefined,
		locationKey: undefined as string | undefined,
	},
}));
vi.mock("../lib/local-files.ts", () => ({
	useLocalFilesAdapter: () => null,
	useLocalFilesContext: () => null,
	localFilesSupported: () => false,
}));
vi.mock("../lib/platform.ts", async (original) => ({
	...(await original<object>()),
	isDesktopExperience: () => false,
}));

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh-CN" } }) }));
vi.mock("../features/auth/index.ts", () => ({ PasswordSetupForm: () => null }));
vi.mock("../updates/controls.tsx", () => ({ UpdateControls: () => null }));
vi.mock("@yonder/ui-data", () => {
	const realtime = { subscribe: () => () => {}, subscribeEvents: () => () => {}, status: "connected" };
	const storage = { get: () => null, set: () => {}, remove: () => {} };
	return {
		useStorageQuota: () => ({}),
		useApi: () => ({}),
		useConnectors: () => ({}),
		useProviders: () => ({}),
		useSceneActions: () => ({ save: { mutateAsync: vi.fn() } }),
		useProviderActions: () => ({ setDefaultOrder: { mutateAsync: vi.fn() } }),
		useTaskSessionModelSaving: () => false,
		modelChoices: () => [],
		useOutwardActions: () => ({ ask: { mutate: () => {}, isPending: false, isSuccess: false, error: null } }),
		chatCacheGeneration: () => 0,
		readChatCache: async () => undefined,
		writeChatCache: async () => {},
		useData: () => ({ realtime, storage }),
		usePresenceReport: () => {},
		useDataQueryClient: () => queryClient,
		keys: {
			contacts: () => ["contacts"],
			conversations: { list: () => ["conversations", "list"] },
			meetings: { liveScene: () => ["meetings", "live-scene"] },
		},
		usePerson: () => ({ id: "person", displayName: "Person" }),
		useBot: () => ({ id: "bot", kind: "bot", ownerId: "person", displayName: "Bot" }),
		useConversations: () => ({
			data: { items: [{ id: "conversation", isPrimary: true, title: "Chat", members: [] }] },
		}),
		useMessages: () => ({ data: { pages: [] } }),
		useHealth: () => ({ data: null }),
		useMe: () => ({ data: { hasPassword: true } }),
		useMeetings: () => ({ data: { items: [] }, isLoading: false, isError: false, refetch: async () => {} }),
		useMeeting: () => ({ data: undefined, isLoading: false, isError: false, refetch: async () => {} }),
		useMeetingActions: () => ({
			retry: { isPending: false, isError: false, mutateAsync: async () => {} },
		}),
		useCompactConversation: () => ({
			isPending: false,
			isError: false,
			data: undefined,
			error: null,
			run() {},
			reset() {},
		}),
		useFriendRequests: () => ({ data: { items: [] } }),
		useContacts: () => ({ data: { items: [] } }),
		useCreateItem: () => ({}),
		useItem: (id: string | null) => ({
			data: id ? { id, source: "conversation", conversationId: id, botMemberId: "bot" } : undefined,
		}),
		useItemSession: (id: string | null) => ({
			data: id
				? {
						conversation: {
							id,
							kind: "direct",
							members: [
								{ kind: "person", memberId: "person" },
								{ kind: "bot", memberId: "bot" },
							],
						},
					}
				: undefined,
		}),
		useItemActions: () => ({ cancel: { isPending: false, mutate: vi.fn() } }),
		useStopReply: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
		useSendMessage: () => ({ mutate: () => {} }),
	};
});
vi.mock("@yonder/ui-shell", async (original) => ({
	...(await original<object>()),
	AppShell: (props: AppShellProps) => {
		capturedShell.back = props.onBack;
		capturedShell.onModeChange = props.onModeChange;
		capturedShell.detailOpen = props.detailOpen;
		capturedShell.locationKey = props.locationKey;
		return (
			<>
				<button type="button" onClick={props.onOpenMe}>
					Open me
				</button>
				<button type="button" onClick={props.onBack}>
					Back
				</button>
				{props.list}
				{props.content}
				{props.composer}
				{props.me?.list}
				{props.me?.pages.map((page) => (
					<div key={page.key}>{page.content}</div>
				))}
				{props.me && (
					<button type="button" onClick={props.me.onClose}>
						Close me
					</button>
				)}
			</>
		);
	},
}));
vi.mock("../features/me/index.ts", () => ({
	useChatQuotaNavigation: () => vi.fn(),
	InviteRailButton: () => null,
	isMeSection: (value: string) => value === "account",
	MeList: ({ onOpen }: { onOpen: (id: string) => void }) => (
		<button type="button" onClick={() => onOpen("account")}>
			Open account
		</button>
	),
	MeSectionPage: ({
		page,
		onOpenPage,
		onModelDirtyChange,
	}: {
		page: string | null;
		onOpenPage: (page: string) => void;
		onModelDirtyChange: (dirty: boolean) => void;
	}) =>
		page ? (
			<div>
				Password page
				<button type="button" onClick={() => onModelDirtyChange(true)}>
					Mark dirty
				</button>
			</div>
		) : (
			<AccountPage onOpen={() => onOpenPage("password")} />
		),
}));
vi.mock("../pages/messages-page.tsx", () => ({
	ConversationPage: ({ conversationId }: { conversationId: string | null }) => <ChatPage id={conversationId} />,
}));
vi.mock("../pages/watches-tab.tsx", () => ({ WatchesTab: () => <div>Watch list</div> }));
vi.mock("../pages/memory-page.tsx", () => ({
	MemoryList: () => {
		useRegisterRecordComposer(() => {});
		return <div>Records mobile list</div>;
	},
	MemoryPage: () => {
		useRegisterRecordComposer(() => {});
		return <div>Records wide page</div>;
	},
}));
vi.mock("../pages/items-detail.tsx", () => ({ ItemDetailPage: () => <div>Item details</div> }));
vi.mock("./composer.tsx", () => ({
	Composer: ({
		draft,
		onDraftChange,
		disabled,
	}: {
		draft: string;
		onDraftChange: (value: string) => void;
		disabled: boolean;
	}) => (
		<input
			aria-label="Composer"
			value={draft}
			disabled={disabled}
			onChange={(event) => onDraftChange(event.target.value)}
		/>
	),
}));

function ChatPage({ id }: { id: string | null }) {
	const [value, setValue] = useState("");
	return (
		<input
			aria-label="Chat state"
			data-conversation={id}
			value={value}
			onChange={(event) => setValue(event.target.value)}
		/>
	);
}

function AccountPage({ onOpen }: { onOpen: () => void }) {
	const [value, setValue] = useState("");
	return (
		<>
			<input aria-label="Account state" value={value} onChange={(event) => setValue(event.target.value)} />
			<button type="button" onClick={onOpen}>
				Open password
			</button>
		</>
	);
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

test("Me layers preserve the selected chat, composer, parent instance and original history entry", async () => {
	await import("./settings-pages.tsx");
	const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], {
		initialEntries: ["/ai?source=list#latest"],
	});
	render(<RouterProvider router={router} />);
	const rootKey = router.state.location.key;
	const chat = screen.getByRole("textbox", { name: "Chat state" });
	const composer = screen.getByRole("textbox", { name: "Composer" });
	await waitFor(() => expect(composer).toBeEnabled());
	fireEvent.change(chat, { target: { value: "retained scroll state" } });
	fireEvent.change(composer, { target: { value: "unsent draft" } });
	await act(() => fireEvent.click(screen.getByRole("button", { name: "Open me" })));
	await act(() => fireEvent.click(screen.getByRole("button", { name: "Open account" })));
	const account = await screen.findByRole("textbox", { name: "Account state" });
	fireEvent.change(account, { target: { value: "parent state" } });
	await act(() => fireEvent.click(screen.getByRole("button", { name: "Open password" })));
	expect(screen.getByText("Password page")).toBeInTheDocument();
	expect(screen.getByRole("textbox", { name: "Account state" })).toBe(account);
	expect(screen.getByRole("textbox", { name: "Chat state" })).toBe(chat);
	expect(chat).toHaveAttribute("data-conversation", "conversation");
	expect(chat).toHaveValue("retained scroll state");
	expect(screen.getByRole("textbox", { name: "Composer" })).toBe(composer);
	expect(composer).toHaveValue("unsent draft");
	await act(() => fireEvent.click(screen.getByRole("button", { name: "Back" })));
	expect(router.state.location.pathname).toBe("/me/account");
	expect(account).toHaveValue("parent state");
	await act(() => fireEvent.click(screen.getByRole("button", { name: "Close me" })));
	expect(router.state.location.key).toBe(rootKey);
	expect(router.state.location.search).toBe("?source=list");
	expect(router.state.location.hash).toBe("#latest");
	expect(composer).toHaveValue("unsent draft");
	router.dispose();
});

test("a refused dirty-form exit leaves the route and page in place", async () => {
	const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], {
		initialEntries: ["/me/account/password"],
	});
	render(<RouterProvider router={router} />);
	const page = await screen.findByText("Password page");
	fireEvent.click(screen.getByRole("button", { name: "Mark dirty" }));
	await act(() => fireEvent.click(screen.getByRole("button", { name: "Back" })));
	expect(screen.getByText("models.discard")).toBeInTheDocument();
	await act(() => fireEvent.click(screen.getByRole("button", { name: "app.cancel" })));
	expect(router.state.location.pathname).toBe("/me/account/password");
	expect(screen.getByText("Password page")).toBe(page);
	await act(() => fireEvent.click(screen.getByRole("button", { name: "Back" })));
	const confirm = screen.getAllByRole("button", { name: "app.discardChanges" }).at(-1);
	if (!confirm) throw new Error("The discard dialog must offer a confirm button");
	await act(() => fireEvent.click(confirm));
	expect(router.state.location.pathname).toBe("/me/account");
	expect(router.state.historyAction).toBe("REPLACE");
	router.dispose();
});

test("a departing page's retained Back callback returns through the current route", async () => {
	const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], { initialEntries: ["/tasks"] });
	render(<RouterProvider router={router} />);
	await act(() => fireEvent.click(screen.getByRole("button", { name: "Open me" })));
	await act(() => router.navigate("/me/about", { state: { tabLocation: "/tasks" } }));
	const departingBack = capturedShell.back;
	expect(departingBack).toBeTypeOf("function");
	await act(() => departingBack?.());
	expect(router.state.location.pathname).toBe("/me");
	expect(capturedShell.back).toBe(departingBack);
	await act(() => departingBack?.());
	expect(router.state.location.pathname).toBe("/tasks");
	expect(router.state.historyAction).toBe("POP");
	router.dispose();
});

test("a second Escape while the first layer leaves still exits the screen behind it", async () => {
	const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], { initialEntries: ["/tasks"] });
	render(<RouterProvider router={router} />);
	await act(() => fireEvent.click(screen.getByRole("button", { name: "Open me" })));
	await act(() => router.navigate("/me/account", { state: { tabLocation: "/tasks" } }));
	const exit = capturedShell.back;
	await act(() => exit?.());
	expect(router.state.location.pathname).toBe("/me");
	// The departing section layer still holds its old props; the exit must follow the live route.
	await act(() => exit?.());
	expect(router.state.location.pathname).toBe("/tasks");
	router.dispose();
});

test("the composer follows the page: the AI's on the task list, the item's inside a task", async () => {
	const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], { initialEntries: ["/tasks"] });
	render(<RouterProvider router={router} />);
	act(() => capturedShell.onModeChange?.("wide"));
	expect(await screen.findByText("Watch list")).toBeVisible();
	expect(screen.getByRole("textbox", { name: "Composer" })).toBeVisible();

	await act(() => router.navigate("/tasks/item-1"));
	expect(await screen.findByText("Item details")).toBeVisible();
	expect(screen.getByRole("textbox", { name: "Composer" })).toBeVisible();

	await act(() => router.navigate("/tasks"));
	expect(await screen.findByText("Watch list")).toBeVisible();
	router.dispose();
});

const records = "/memory?view=recall&mode=files#recent";
const recordState = {
	fromRecord: "note-1",
	tabLocation: records,
	recordParentState: { recordParent: true, recordOriginKey: "list", recallTag: "reports" },
};

function mockRecordTask(item: object | null, error?: Error) {
	vi.spyOn(data, "useItem").mockReturnValue(
		(item
			? { isSuccess: true, data: { id: "old", source: "subtask", botMemberId: "bot", ...item } }
			: { isError: true, error }) as unknown as ReturnType<typeof data.useItem>,
	);
	vi.spyOn(data, "useConversations").mockReturnValue({
		data: {
			items: [
				{
					id: "main",
					kind: "direct",
					isPrimary: true,
					members: [
						{ kind: "person", memberId: "person" },
						{ kind: "bot", memberId: "bot" },
					],
				},
			],
		},
	} as ReturnType<typeof data.useConversations>);
	return vi.spyOn(data, "useItemSession");
}

test.each(["subtask", "schedule_run"])(
	"records open the existing owner chat for %s and Back restores the list",
	async (source) => {
		const sessions = mockRecordTask({ source });
		const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], { initialEntries: [records] });
		render(<RouterProvider router={router} />);
		await act(() => router.navigate("/tasks/old", { state: recordState }));
		expect(router.state.location.pathname + router.state.location.search).toBe("/ai?activity=items&focus=old");
		expect(router.state.location.state).toEqual(recordState);
		expect(router.state.historyAction).toBe("REPLACE");
		await act(() => capturedShell.back?.());
		const { pathname, search, hash } = router.state.location;
		expect(pathname + search + hash).toBe(records);
		expect(sessions.mock.calls.every(([id]) => !id)).toBe(true);
		router.dispose();
	},
);

test.each([
	{ source: "conversation" },
	{ source: "meeting" },
	{ source: "visit" },
	{ archived: true },
	{ botMemberId: "removed" },
	{ id: "unexpected" },
	null,
])("a record with no safe direct chat preserves its original detail without creating a session: %j", async (item) => {
	const sessions = mockRecordTask(item);
	const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], { initialEntries: [records] });
	render(<RouterProvider router={router} />);
	await act(() => router.navigate("/tasks/old", { state: recordState }));
	const { pathname, search, hash, state } = router.state.location;
	expect(pathname + search + hash).toBe("/memory?view=recall&mode=files&record=note-1#recent");
	const unavailable = item && ("archived" in item || "botMemberId" in item || "id" in item);
	expect(state).toEqual({ ...recordState.recordParentState, ...(unavailable && { recordTaskUnavailable: true }) });
	expect(router.state.historyAction).toBe("REPLACE");
	expect(sessions.mock.calls.every(([id]) => !id)).toBe(true);
	router.dispose();
});

const recordErrors = [
	{ status: 403, code: "forbidden" },
	{ status: 404, code: "not_found" },
	{ status: 503, code: "upstream_unavailable" },
] as const;
test.each(recordErrors)(
	"a record hides a permanently unavailable task, but a temporary error can retry ($status)",
	async ({ status, code }) => {
		const sessions = mockRecordTask(null, new ApiError({ code, status, message: "unavailable" }));
		const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], { initialEntries: [records] });
		render(<RouterProvider router={router} />);
		await act(() => router.navigate("/tasks/old", { state: recordState }));
		expect(router.state.location.pathname).toBe("/memory");
		expect(Boolean(router.state.location.state?.recordTaskUnavailable)).toBe(status !== 503);
		expect(sessions.mock.calls.every(([id]) => !id)).toBe(true);
		router.dispose();
	},
);

test.each(recordErrors)(
	"explicit task error $status returns to the existing original once",
	async ({ status, code }) => {
		const sessions = mockRecordTask(null, new ApiError({ code, status, message: "unavailable" }));
		const origin = "/memory?record=note-1";
		const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], { initialEntries: [records] });
		render(<RouterProvider router={router} />);
		await act(() => router.navigate(origin, { state: { recordParent: true } }));
		const state = {
			...recordState,
			tabLocation: origin,
			explicitRecordTask: true,
			recordParentState: { recordParent: true, recordOriginKey: router.state.location.key },
		};
		await act(() => router.navigate("/tasks/old", { state }));
		expect(router.state.location.pathname + router.state.location.search).toBe(origin);
		expect(Boolean(router.state.location.state.recordTaskUnavailable)).toBe(status !== 503);
		await act(() => router.navigate(-1));
		expect(router.state.location.hash).toBe("#recent");
		expect(sessions.mock.calls.every(([id]) => !id)).toBe(true);
		router.dispose();
	},
);

test("only an explicit action on the same original can open the separate discussion", async () => {
	const sessions = mockRecordTask({ source: "meeting" });
	const origin = "/memory?record=note-1";
	const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], { initialEntries: [records, origin] });
	render(<RouterProvider router={router} />);
	const state = { ...recordState, tabLocation: origin, explicitRecordTask: true };
	await act(() => router.navigate("/tasks/old", { state }));
	expect(router.state.location.pathname).toBe("/tasks/old");
	expect(sessions).toHaveBeenCalledWith("old");
	await act(() => capturedShell.back?.());
	expect(router.state.location.pathname + router.state.location.search).toBe(origin);
	router.dispose();
});

test("an unavailable task opened from its record detail pops back without stacking the detail twice", async () => {
	const sessions = mockRecordTask({ source: "meeting" });
	const origin = "/memory?record=note-1";
	const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], { initialEntries: [records, origin] });
	render(<RouterProvider router={router} />);
	const key = router.state.location.key;
	await act(() => router.navigate("/tasks/old", { state: { ...recordState, tabLocation: origin } }));
	expect(router.state.location.key).toBe(key);
	expect(router.state.historyAction).toBe("POP");
	expect(sessions.mock.calls.every(([id]) => !id)).toBe(true);
	router.dispose();
});

test.each(["mobile", "wide"] as const)(
	"the records page shows only the record button in the bottom dock and no AI composer (%s)",
	async (mode) => {
		const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], { initialEntries: ["/memory"] });
		render(<RouterProvider router={router} />);
		act(() => capturedShell.onModeChange?.(mode));
		expect(await screen.findByText(mode === "wide" ? "Records wide page" : "Records mobile list")).toBeVisible();
		expect(screen.getByRole("button", { name: "records.add" })).toBeVisible();
		expect(screen.queryByRole("textbox", { name: "Composer" })).not.toBeInTheDocument();
		router.dispose();
	},
);

test("Back from the private profile restores the original Recall list entry", async () => {
	const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], {
		initialEntries: ["/memory?view=recall&mode=timeline"],
	});
	render(<RouterProvider router={router} />);
	const source = router.state.location.key;
	await act(() => router.navigate("/memory/about"));
	await act(() => capturedShell.back?.());
	expect(router.state.location.key).toBe(source);
	expect(router.state.historyAction).toBe("POP");
	router.dispose();
});

test("legacy /tasks/scheduled renders as the tasks root and restores the original history entry", async () => {
	const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], {
		initialEntries: ["/tasks/scheduled?from=legacy#top"],
	});
	render(<RouterProvider router={router} />);
	const rootKey = router.state.location.key;
	act(() => capturedShell.onModeChange?.("wide"));
	expect(await screen.findByText("Watch list")).toBeVisible();
	expect(screen.queryByText("Item details")).not.toBeInTheDocument();
	expect(capturedShell.detailOpen).toBe(false);
	expect(capturedShell.locationKey).toBe("/tasks");

	await act(() => fireEvent.click(screen.getByRole("button", { name: "Open me" })));
	await act(() => fireEvent.click(screen.getByRole("button", { name: "Close me" })));
	expect(router.state.location.key).toBe(rootKey);
	expect(router.state.location.pathname).toBe("/tasks/scheduled");
	expect(router.state.location.search).toBe("?from=legacy");
	expect(router.state.location.hash).toBe("#top");

	await act(() => router.navigate("/tasks/item-1"));
	expect(await screen.findByText("Item details")).toBeVisible();
	expect(capturedShell.detailOpen).toBe(true);
	expect(capturedShell.locationKey).toBe("/tasks/item-1");

	await act(() => router.navigate("/tasks"));
	expect(await screen.findByText("Watch list")).toBeVisible();
	expect(capturedShell.detailOpen).toBe(false);
	expect(capturedShell.locationKey).toBe("/tasks");
	router.dispose();
});
