// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import type { Conversation } from "@yonder/protocol";
import type { AppShellProps } from "@yonder/ui-shell";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ items: [] as Conversation[] }));
vi.mock("../lib/local-files.ts", () => ({
	useLocalFilesAdapter: () => null,
	useLocalFilesContext: () => null,
	localFilesSupported: () => false,
}));
vi.mock("../lib/contact-window.ts", () => ({ listenForContactAdded: async () => () => {} }));
vi.mock("../lib/platform.ts", async (original) => ({
	...(await original<object>()),
	isDesktopExperience: () => false,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../features/auth/index.ts", () => ({ PasswordSetupForm: () => null }));
vi.mock("../features/me/index.ts", () => ({
	useChatQuotaNavigation: () => vi.fn(),
	InviteRailButton: () => null,
	isMeSection: () => false,
	MeList: () => null,
	MeSectionPage: () => null,
}));
// HEAD keeps the real module for its resume helpers; the capsule itself draws nothing here.
vi.mock("../features/meetings/index.ts", async (original) => ({
	...(await original<object>()),
	MeetingRecorderCapsule: () => null,
}));
vi.mock("../updates/controls.tsx", () => ({ UpdateControls: () => null }));
vi.mock("../pages/messages-page.tsx", () => ({
	ConversationPage: () => <div>Conversation</div>,
}));
vi.mock("./composer.tsx", () => ({ Composer: () => <div data-testid="composer" /> }));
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
		useDataQueryClient: () => ({
			invalidateQueries: () => {},
			getQueryData: () => undefined,
			setQueryData: () => undefined,
			getQueryState: () => undefined,
			getQueryCache: () => ({ subscribe: () => () => {} }),
		}),
		keys: {
			contacts: () => ["contacts"],
			conversations: { list: () => ["conversations", "list"] },
			meetings: { liveScene: () => ["meetings", "live-scene"] },
		},
		usePerson: () => ({ id: "host", displayName: "Host" }),
		useBot: () => ({ id: "ownbot", displayName: "My BOT" }),
		useConversations: () => ({ data: { items: state.items } }),
		useMessages: () => ({ data: { pages: [] } }),
		useMe: () => ({ data: { hasPassword: true } }),
		useHealth: () => ({ data: null }),
		useSkills: () => ({ data: { items: [] } }),
		useFriendRequests: () => ({ data: { items: [] } }),
		useContacts: () => ({ data: { items: [] } }),
		useCreateItem: () => ({}),
		useItem: () => ({ data: undefined }),
		useItemSession: () => ({}),
		useItemActions: () => ({ cancel: { isPending: false, mutate: vi.fn() } }),
		useStopReply: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
		useSendMessage: () => ({ mutate: () => {} }),
		useCompactConversation: () => ({ isPending: false, isError: false, run() {}, reset() {} }),
	};
});
vi.mock("./use-meeting-upload.ts", () => ({ useMeetingUpload: () => {} }));
vi.mock("./use-meeting-recorder.ts", () => ({
	useMeetingRecorder: () => ({ state: { recordings: [], activeId: null } }),
}));
vi.mock("@yonder/ui-shell", async (original) => ({
	...(await original<object>()),
	AppShell: (props: AppShellProps) => <div data-testid="shell">{props.composer}</div>,
}));

import { AppFrame } from "./app-frame.tsx";

// The account's live scene is read over the network; these frame tests have no recording in progress.
vi.mock("../features/meetings/meeting-live-scene.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("../features/meetings/meeting-live-scene.ts")>()),
	useMeetingLiveScene: () => null,
}));

const visitConversation = (role: "host" | "visitor"): Conversation => ({
	id: "visit-conversation",
	kind: "direct",
	title: null,
	members: [
		{ memberId: "host", kind: "person", handle: "owner", displayName: "Host", avatarUrl: null },
		{ memberId: "visitor", kind: "person", handle: "stranger", displayName: "Stranger", avatarUrl: null },
		{ memberId: "otherbot", kind: "bot", handle: "otherbot", displayName: "Other BOT", avatarUrl: null },
	],
	visit: {
		id: "visit",
		role,
		state: role === "host" ? "pending" : "trial",
		trialSent: 3,
		trialLimit: 3,
		botId: "otherbot",
	},
	lastMessageAt: null,
	unreadCount: 0,
	pinned: false,
	version: 1,
});

function renderAt(path: string) {
	const router = createMemoryRouter([{ path: "*", element: <AppFrame /> }], { initialEntries: [path] });
	render(<RouterProvider router={router} />);
	return router;
}

test("the owner of the Bot being talked to watches the visit with no composer", () => {
	state.items = [visitConversation("host")];
	const router = renderAt("/ai/visits/visit-conversation");
	expect(screen.getByTestId("shell")).toBeEmptyDOMElement();
	router.dispose();
});
