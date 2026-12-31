import { useData, usePerson } from "@yonder/ui-data";
import type { LayoutMode } from "@yonder/ui-shell";
import { BOT_VISITS, locate, MAIN_CONVERSATION, SidePanelProvider } from "@yonder/ui-shell";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { isMeSection } from "../features/me/index.ts";
import { isDesktopExperience } from "../lib/platform.ts";
import { type ChatSourceRequest, ChatSourceSheet, openChatSourcePanel } from "../pages/chat-source-context.tsx";
import {
	conversationPeer,
	conversationTitle,
	primaryConversation,
	selectedConversation,
} from "../pages/conversation-presentation.tsx";
import { readMemoryView, showsMemoryBack } from "../pages/memory/memory-view.ts";
import { useContactScreens } from "./contact-screens.tsx";
import {
	isMixedGroup,
	isPeopleConversation,
	isVisiblePeopleConversation,
	PEOPLE_ENABLED,
	peopleChatId,
	peopleChatPath,
} from "./conversation-path.ts";
import { ProductLinkContext, useProductLinks } from "./product-links.ts";
import { DetailDiscardDialog } from "./side-panel.tsx";
import { useConversationGroups } from "./use-conversation-groups.ts";
import { useConversationRemoval } from "./use-conversation-removal.ts";
import { useDetailTabs } from "./use-detail-tabs.ts";
import { hasTaskOpener, useFrameBack } from "./use-frame-back.ts";
import { useLastDesktopMessage } from "./use-last-desktop-message.ts";
import { useMeEntry } from "./use-me-entry.ts";
import { useModelDirtyGuard } from "./use-model-dirty-guard.tsx";
import { type PageNavigationState, usePageNavigation } from "./use-page-navigation.ts";
import { MAIN_BOT_PATH, usePhoneTabs } from "./use-phone-tabs.ts";

export { MAIN_BOT_PATH };

export function useFrameNavigation() {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const location = useLocation();
	const person = usePerson();
	const desktop = isDesktopExperience();

	const { realtime, storage } = useData();
	const connectionStatus = useSyncExternalStore(
		realtime.subscribe,
		() => realtime.status,
		() => "idle",
	);
	const disconnected = connectionStatus === "reconnecting";
	const [layoutMode, setLayoutMode] = useState<LayoutMode | null>(null);
	const [sideCover, setSideCover] = useState(false);
	const [chatSourceSheet, setChatSourceSheet] = useState<ChatSourceRequest | null>(null);

	const phone = !desktop && (layoutMode === "mobile" || layoutMode === null);
	const previousLocation = useRef("/ai");
	const located = locate(location.pathname);
	const meOpen = located !== null && located.tab === null;
	const path = `${location.pathname}${location.search}${location.hash}`;
	useEffect(() => {
		if (located?.tab) previousLocation.current = path;
	}, [located?.tab, path]);

	const settingsState = location.state as PageNavigationState | null;
	const remembered = settingsState?.tabLocation;
	const tabLocation = meOpen ? remembered || previousLocation.current : path;
	const base = meOpen ? locate(tabLocation.split(/[?#]/)[0] ?? "/ai") : located;
	const tab = base?.tab ?? "ai";
	const [openedDetail = null, subSelection = null] = base?.detail ?? [];

	const groups = useConversationGroups();
	const { items, classify, ctx: groupsContext, unread: unreadMarks } = groups;
	const bot = groupsContext.bot ?? undefined;
	const { contacts } = groupsContext;

	const visitsRoute = tab === "ai" && openedDetail === BOT_VISITS;
	const visitFolder = visitsRoute && !subSelection;
	const people = tab === "people";
	const contactsSegment = people && openedDetail === "contacts";
	const selection = contactsSegment ? subSelection : visitsRoute ? (subSelection ?? BOT_VISITS) : openedDetail;
	const peopleAction = people && (selection === "group" || selection === "add");
	const memoryView = readMemoryView(tab === "memory" ? selection : null, subSelection);

	// Pages that are not the AI's still talk to it: the last Bot chat the AI page showed.
	const lastAi = useLastDesktopMessage(
		person?.id,
		tab === "ai" && !visitsRoute ? (openedDetail ?? MAIN_CONVERSATION) : null,
		items,
	);
	const settingsDetail = meOpen ? located.detail : [];
	const [first = null] = settingsDetail;
	const section = first && isMeSection(first) ? first : null;
	const directQuota = section === "quota" && settingsState?.fromChatQuota === true;
	const meEntry = useMeEntry(storage, person?.id, directQuota ? null : section);
	const splitMe = desktop && layoutMode === "wide";
	useEffect(() => {
		if (splitMe && meOpen && !first && person) {
			navigate(meEntry, { replace: true, state: location.state });
		}
	}, [splitMe, meOpen, first, person, meEntry, navigate, location.state]);

	const navigation = usePageNavigation(tabLocation);
	const aiSelection = tab === "ai" ? (visitsRoute ? subSelection : openedDetail) : lastAi;
	const aiConversation = selectedConversation(items, aiSelection, bot?.id, visitsRoute);
	const chatId = people && base ? peopleChatId(base.detail) : undefined;
	const selectedPeople = chatId ? items?.find((item) => item.id === chatId) : undefined;
	// A history may render in the frame, but must never become a composer or side panel target.
	const peopleHistory = selectedPeople && isMixedGroup(selectedPeople, person?.id) ? selectedPeople : undefined;
	const conversation = people
		? selectedPeople && isPeopleConversation(selectedPeople)
			? selectedPeople
			: undefined
		: aiConversation && (visitsRoute || classify(aiConversation) === "own-bot")
			? aiConversation
			: undefined;
	const contactScreens = useContactScreens(
		contactsSegment ? base?.detail : undefined,
		contactsSegment ? (peopleHistory ?? conversation) : undefined,
		contacts,
		items,
		navigation,
	);
	const watchingVisit = tab === "ai" && conversation?.visit?.role === "host";
	const chatTab = tab === "ai" || people;
	const taskSelection = tab === "tasks" ? selection : null;
	const composerKind: "item" | "ai" | "people" | null = people
		? conversation
			? "people"
			: null
		: taskSelection
			? "item"
			: tab === "memory" || visitsRoute || watchingVisit
				? null
				: "ai";

	const primary = primaryConversation(items, bot?.id);
	const mobileBot = phone && tab === "ai" && !visitsRoute;
	const activePeer =
		mobileBot && conversation?.kind === "direct" ? conversationPeer(conversation, person?.id) : undefined;
	const tabs = usePhoneTabs(navigation, phone, mobileBot);

	const layers = useDetailTabs(
		desktop,
		person?.id,
		path,
		meOpen,
		conversation?.id ?? primary?.id,
		tab === "ai",
		desktop,
	);
	const {
		modelDirty,
		setBotDirty,
		setMemoryDirty,
		isDirty,
		dialog: discardDialog,
	} = useModelDirtyGuard(layoutMode ?? "mobile", desktop, layers);
	const removedConversation = useConversationRemoval(layers, navigation, realtime);

	const primaryResource =
		taskSelection && taskSelection !== "new"
			? `task:${taskSelection}`
			: memoryView.kind === "file"
				? `memory:${memoryView.path}`
				: null;
	const sideControls = useMemo(() => ({ ...layers.controls, primaryResource }), [layers.controls, primaryResource]);

	const productLinks = useProductLinks(
		tabLocation,
		bot?.id,
		(id) => {
			const item = items?.find((entry) => entry.id === id);
			if (item && PEOPLE_ENABLED && isVisiblePeopleConversation(item, person?.id)) return peopleChatPath(id);
			if (!item || classify(item) !== "own-bot") return;
			return item.id === primary?.id ? "/ai" : `/ai/${encodeURIComponent(item.id)}`;
		},
		sideControls,
		(request) => {
			if (desktop) {
				const target = items?.find((entry) => entry.id === request.conversationId);
				const title = (target ? conversationTitle(target, person?.id) : "") || t("memory.chatSourceTitle");
				openChatSourcePanel(sideControls, request, title);
			} else {
				setChatSourceSheet(request);
			}
		},
	);

	const detailOpen = tab === "ai" ? false : selection !== null;
	const fromTimeline = Boolean(chatTab && !visitsRoute && settingsState?.fromTimeline);
	const showContentBack =
		showsMemoryBack(memoryView) ||
		peopleAction ||
		(contactsSegment && detailOpen) ||
		visitsRoute ||
		fromTimeline ||
		(Boolean(taskSelection) && hasTaskOpener(settingsState));
	const back = useFrameBack({ navigation, tabs, tab, tabLocation, splitMe, search: location.search });

	return {
		navigate,
		location,
		person,
		desktop,
		disconnected,
		layoutMode,
		setLayoutMode,
		sideCover,
		setSideCover,
		chatSourceSheet,
		setChatSourceSheet,
		phone,
		meOpen,
		path,
		settingsState,
		tabLocation,
		base,
		tab,
		groups,
		items,
		groupsContext,
		unreadMarks,
		bot,
		contacts,
		visitsRoute,
		visitFolder,
		selection,
		openedDetail,
		contactScreens,
		memoryView,
		settingsDetail,
		directQuota,
		section,
		meEntry,
		splitMe,
		navigation,
		peopleHistory,
		conversation,
		chatTab,
		taskSelection,
		composerKind,
		primary,
		mobileBot,
		activePeer,
		tabs,
		layers,
		modelDirty,
		setBotDirty,
		setMemoryDirty,
		isDirty,
		discardDialog,
		removedConversation,
		sideControls,
		productLinks,
		detailOpen,
		showContentBack,
		back,
	};
}

export type FrameNavigationState = ReturnType<typeof useFrameNavigation>;

export function FrameNavigationProviders({ nav, children }: { nav: FrameNavigationState; children: ReactNode }) {
	return (
		<ProductLinkContext value={nav.productLinks}>
			<SidePanelProvider value={nav.sideControls}>{children}</SidePanelProvider>
		</ProductLinkContext>
	);
}

export function FrameNavigationOverlays({ nav }: { nav: FrameNavigationState }) {
	return (
		<>
			<ChatSourceSheet request={nav.chatSourceSheet} onClose={() => nav.setChatSourceSheet(null)} />
			{nav.discardDialog}
			<DetailDiscardDialog layers={nav.layers} mode={nav.layoutMode ?? "mobile"} desktop={nav.desktop} />
		</>
	);
}
