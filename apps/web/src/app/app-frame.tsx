import { Avatar, Logo } from "@yonder/ui-components";
import { useBot, useContacts, useConversations, useData, usePerson, useSkills } from "@yonder/ui-data";
import type { LayoutMode } from "@yonder/ui-shell";
import { AppShell, BOT_VISITS, locate, MAIN_CONVERSATION, SidePanelProvider, tabPath } from "@yonder/ui-shell";
import type { ReactNode } from "react";
import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { InviteRailButton, isMeSection } from "../features/me/index.ts";
import {
	MeetingPanelProvider,
	useRecordingCover,
	useRecordingInFrame,
} from "../features/meetings/meeting-recording-host.tsx";
import { eligibleMeetingTarget, openMeetingSource } from "../features/meetings/meeting-recording-surface.tsx";
import { useLocalFilesAdapter } from "../lib/local-files.ts";
import { isDesktopExperience, isMacDesktopShell } from "../lib/platform.ts";
import { primaryConversation, selectedConversation } from "../pages/conversation-presentation.tsx";
import { readMemoryView, showsMemoryBack } from "../pages/memory/memory-view.ts";
import { NotFoundPage } from "../pages/not-found-page.tsx";
import { BotTabAvatar } from "../pages/unread-badge.tsx";
import { UpdateReadyButton } from "../updates/ready-button.tsx";
import { UpdateTopNotice } from "../updates/top-notice.tsx";
import { useReconnectNotice } from "./app-notice.tsx";
import { AppWorkViews } from "./app-work-views.tsx";
import { AskMainBotProvider } from "./ask-main-bot.tsx";
import { ChunkBoundary } from "./chunk-boundary.tsx";
import { mentionInDraft } from "./completion/mention-in-draft.ts";
import { ComposerQuoteContext } from "./composer-quote.tsx";
import { directConversationFor } from "./contact-conversation.ts";
import { useContactScreens } from "./contact-screens.tsx";
import { PEOPLE_PATH } from "./conversation-path.ts";
import { FileDropZone } from "./file-drop-zone.tsx";
import { chatDockFor, frameTabLabels } from "./frame-chrome.tsx";
import { type ComposerKind, FrameComposer } from "./frame-composer.tsx";
import { FrameEffects } from "./frame-effects.tsx";
import { frameMeStack } from "./frame-me-stack.tsx";
import { frameScreens } from "./frame-screens/index.tsx";
import { MessageNotifications, notificationDestination } from "./message-notifications.tsx";
import { PhoneSidebarContent } from "./phone-sidebar-content.tsx";
import { DetailDiscardDialog, useSideStack } from "./side-panel.tsx";
import { BotPresetOverlay } from "./task-bot-drawer.tsx";
import { useContactAdded } from "./use-contact-added.ts";
import { useConversationGroups } from "./use-conversation-groups.ts";
import { useConversationRemoval } from "./use-conversation-removal.ts";
import { useDetailTabs } from "./use-detail-tabs.ts";
import { useFrameBack } from "./use-frame-back.ts";
import { useFrameChat } from "./use-frame-chat.ts";
import { useFrameMeeting } from "./use-frame-meeting.ts";
import { useLastDesktopMessage } from "./use-last-desktop-message.ts";
import { useMeEntry } from "./use-me-entry.ts";
import { useMeetingLink } from "./use-meeting-link.ts";
import { useModelDirtyGuard } from "./use-model-dirty-guard.tsx";
import { type PageNavigationState, usePageNavigation } from "./use-page-navigation.ts";
import { MAIN_BOT_PATH, usePhoneTabs } from "./use-phone-tabs.ts";
import { useTaskPreset } from "./use-task-preset.ts";
import { useTrayRecordingActions } from "./use-tray-recording-actions.ts";
export function AppFrame() {
	const localFiles = useLocalFilesAdapter();
	const { t } = useTranslation();
	const navigate = useNavigate();
	const location = useLocation();
	const person = usePerson();
	const bot = useBot();
	const meeting = useFrameMeeting(person?.id ?? null);
	const desktop = isDesktopExperience();

	const { realtime, storage, api } = useData();
	const connectionStatus = useSyncExternalStore(
		realtime.subscribe,
		() => realtime.status,
		() => "idle",
	);
	const disconnected = connectionStatus === "reconnecting";
	const conversations = useConversations();
	const skills = useSkills();
	const contacts = useContacts();
	const [layoutMode, setLayoutMode] = useState<LayoutMode | null>(null);
	const desktopBotToolbar = desktop && (layoutMode === "wide" || layoutMode === "medium");
	const [sideCover, setSideCover] = useState(false);
	const [composerAttachmentOpen, setComposerAttachmentOpen] = useState(false);
	const [chatOpen, setChatOpen] = useState(0);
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
	const [openedDetail = null, subSelection = null, thirdSelection = null] = base?.detail ?? [];
	const { items, classify, unread: unreadMarks } = useConversationGroups();
	const visitsRoute = tab === "ai" && openedDetail === BOT_VISITS;
	const visitFolder = visitsRoute && !subSelection;
	const peopleContacts = tab === "people" && openedDetail === "contacts";
	const requestsRoute = peopleContacts && subSelection === "requests";
	const requestId = requestsRoute ? thirdSelection : null;
	const contactHandle = peopleContacts && subSelection === "profile" ? thirdSelection : null;
	const selection =
		tab === "people"
			? peopleContacts
				? thirdSelection
				: openedDetail
			: visitsRoute
				? (subSelection ?? BOT_VISITS)
				: openedDetail;
	// Pages that are not the AI's still talk to it: the last Bot chat the AI page showed.
	const lastAi = useLastDesktopMessage(
		person?.id,
		tab === "ai" && !visitsRoute ? (openedDetail ?? MAIN_CONVERSATION) : null,
		items,
	);
	const settingsDetail = meOpen ? located.detail : [];
	const [first = null] = settingsDetail;
	const section = first && isMeSection(first) ? first : null;
	const meEntry = useMeEntry(storage, person?.id, section);
	const splitMe = desktop && layoutMode === "wide";
	useEffect(() => {
		if (splitMe && meOpen && !first && person) {
			navigate(meEntry, { replace: true, state: location.state });
		}
	}, [splitMe, meOpen, first, person, meEntry, navigate, location.state]);
	const navigation = usePageNavigation(tabLocation);
	useContactAdded(navigation);
	const contactConversation = directConversationFor(contactHandle, contacts.data?.items, items);
	const aiSelection = tab === "ai" ? (visitsRoute ? subSelection : openedDetail) : lastAi;
	const aiConversation = selectedConversation(items, aiSelection, bot?.id, visitsRoute);
	const ownBotChat =
		aiConversation && (visitsRoute || classify(aiConversation) === "own-bot") ? aiConversation : undefined;
	const conversation =
		tab === "people"
			? peopleContacts
				? contactConversation
				: items?.find((item) => item.id === openedDetail)
			: ownBotChat;
	const watchingVisit = tab === "ai" && conversation?.visit?.role === "host";
	const chatTab = tab === "ai" || tab === "people";
	const taskSelection = tab === "tasks" && selection !== "scheduled" ? selection : null;
	const composerKind: ComposerKind | null = taskSelection
		? "item"
		: tab === "people"
			? "person"
			: tab === "ai" && (visitsRoute || watchingVisit)
				? null
				: "ai";
	const chat = useFrameChat({
		personId: person?.id,
		conversation,
		task: taskSelection,
		onCreated: (id) => {
			if (navigation.current() === "/tasks/new") navigate(`/tasks/${encodeURIComponent(id)}`, { replace: true });
		},
	});
	const { draft, compact } = chat;
	const primary = primaryConversation(items, bot?.id);
	const mobileBot = phone && tab === "ai" && !visitsRoute;
	const tabs = usePhoneTabs(navigation, phone, mobileBot);
	const recordingConversation = eligibleMeetingTarget(
		!taskSelection ? conversation : undefined,
		(id) =>
			id === bot?.id ||
			Boolean(contacts.data?.items.some((member) => member.id === id && person && member.ownerId === person.id)),
	);
	const primaryRecordingTarget = primary ? eligibleMeetingTarget(primary, (id) => id === bot?.id) : undefined;
	useTrayRecordingActions(primaryRecordingTarget, meeting);
	useMeetingLink();
	const layers = useDetailTabs(
		desktop,
		person?.id,
		path,
		meOpen,
		[conversation?.id ?? primary?.id, layoutMode === "wide"],
		tab === "ai" || (tab === "people" && Boolean(conversation)),
		desktopBotToolbar,
	);
	const {
		modelDirty,
		setBotDirty,
		setMemoryDirty,
		isDirty,
		dialog: discardDialog,
	} = useModelDirtyGuard(layoutMode ?? "mobile", desktop, layers);
	const removedConversation = useConversationRemoval({
		layers,
		navigation,
		pathname: location.pathname,
		meOpen,
		desktop,
		contactConversation,
		realtime,
	});
	const aiDockHere = composerKind === "ai" && Boolean(conversation) && !chat.localTask;
	const preset = useTaskPreset({
		person,
		primary,
		conversation: composerKind === "ai" ? conversation : undefined,
		draft,
		open: navigation.open,
		mobile: phone && !taskSelection,
		path: location.pathname,
		composerHere: aiDockHere,
		onAi: tab === "ai",
	});
	const memoryView = readMemoryView(tab === "memory" ? selection : null, subSelection);
	const primaryResource =
		taskSelection && taskSelection !== "new"
			? `task:${taskSelection}`
			: memoryView.kind === "file"
				? `memory:${memoryView.path}`
				: null;
	const sideControls = useMemo(() => ({ ...layers.controls, primaryResource }), [layers.controls, primaryResource]);
	const segmentRoot = (tab === "tasks" && selection === "scheduled") || peopleContacts;
	const detailOpen =
		tab === "ai" || tab === "ideas"
			? false
			: tab === "people"
				? Boolean(peopleContacts ? (thirdSelection ?? requestsRoute) : openedDetail)
				: selection !== null && !segmentRoot;
	const { surface: recordingSurface } = useRecordingInFrame({
		layers,
		ownerId: person?.id ?? null,
		foregroundConversationId: !meOpen && chatTab && !preset.drawerOpen ? conversation?.id : undefined,
		target: primaryRecordingTarget?.id,
		session: meeting,
		showSource: (target) => openMeetingSource(chatTab ? conversation?.id : undefined, target.id, primary?.id, tabs.go),
		onSendMessage: (text) => chat.sendText(text),
	});
	const { side, openMember, openHandle, botSettings } = useSideStack({
		layers,
		settings: meOpen,
		// The workspace composer may use a Bot even when no chat is foregrounded.
		currentConversation: chatTab ? conversation : undefined,
		personId: person?.id,
		defaultBot: bot,
		contacts: contacts.data?.items,
		recordingCover: useRecordingCover(),
		onRecordingCollapse: recordingSurface.collapse,
		botStatusMode: desktopBotToolbar ? "manual" : layoutMode === "wide" ? "inline" : "cover",
		onBotDeleted: removedConversation,
		onLeftGroup: (id) => {
			if (conversation?.id === id) navigation.back(PEOPLE_PATH);
		},
	});
	const back = useFrameBack({ navigation, tabs, tab, tabLocation, splitMe, search: location.search, phone });
	const contactScreens = useContactScreens(contactHandle, requestId, requestsRoute, contacts.data?.items, navigation);
	const { list, content } = base
		? frameScreens(tab, {
				phone,
				desktop,
				meOpen,
				sideCover,
				sideExpanded: side.expanded,
				disconnected,
				opened: openedDetail,
				selection,
				conversation,
				conversationsLoaded: Boolean(conversations.data),
				contacts: contacts.data?.items,
				visits: { route: visitsRoute, folder: visitFolder, watching: watchingVisit },
				chatOpen,
				taskSelection,
				memoryView,
				chat,
				navigation,
				tabs,
				preset,
				layers,
				contactScreens,
				contactConversation,
				onOpenChat: () => setChatOpen((previous) => previous + 1),
				onOpenMeetings: primaryRecordingTarget ? () => recordingSurface.start(primaryRecordingTarget) : undefined,
				onOpenMember: openMember,
				onOpenHandle: openHandle,
				botSettings,
				onMention: draft.loaded ? (id, name) => mentionInDraft(draft, id, name) : undefined,
				onMemoryDirty: setMemoryDirty,
			})
		: { list: null, content: <NotFoundPage /> };
	// People mounts a conversation frame even with no chat selected; Memory has a real wide-screen timeline.
	const workspaceContentAvailable =
		Boolean(content) &&
		(tab === "memory" || (tab === "people" && !peopleContacts ? Boolean(conversation) : detailOpen));
	const me = meOpen
		? frameMeStack({
				section,
				detail: settingsDetail,
				channelOrigin: settingsState?.channelOriginBotId,
				locationKey: location.key,
				closeLabel: t("app.close"),
				onClose: () => navigation.back(tabLocation),
				defer: deferred,
				onOpen: navigation.open,
				onBack: navigation.back,
				onBotDirtyChange: setBotDirty,
				onBotDeleted: removedConversation,
				legacy: {
					localFiles,
					onModelDirtyChange: (dirty) => {
						modelDirty.current = dirty;
					},
				},
			})
		: undefined;
	function deferred(content: ReactNode): ReactNode {
		return (
			<ChunkBoundary resetKey={path}>
				<Suspense fallback={null}>{content}</Suspense>
			</ChunkBoundary>
		);
	}
	const composer =
		chat.localTask || composerKind === null ? null : (
			<FrameComposer
				draft={draft}
				chat={chat}
				compact={compact}
				microphoneOccupied={Boolean(meeting.active || meeting.interrupted || meeting.recorder.busy)}
				onVoiceActivityChange={meeting.setShortVoiceActive}
				recipientName={chat.recipientName ?? bot?.displayName ?? null}
				mobilePicker={!desktop}
				onAttachmentPanelChange={mobileBot && !preset.drawerOpen ? setComposerAttachmentOpen : undefined}
				onMeeting={recordingConversation ? () => recordingSurface.start(recordingConversation) : undefined}
				disconnected={disconnected}
				sendOnEnter={desktop}
				skills={skills.data?.items}
				contacts={contacts.data?.items}
				bot={bot}
				kind={composerKind}
				personId={person?.id}
				taskSelection={taskSelection}
				api={api}
				onAfterSend={
					composerKind === "ai" && tab !== "ai" && conversation
						? () => (desktop ? layers.open({ kind: "ai", conversationId: conversation.id }) : preset.openSheet())
						: undefined
				}
			/>
		);
	const dock =
		composerKind === null ? null : chatDockFor(composer, composerKind === "item", Boolean(conversation), conversation);
	const chatVisible = !meOpen && dock === composer && Boolean(chat.target || taskSelection === "new");
	useReconnectNotice(disconnected, chatVisible, person?.id);
	const workViewsContext = { ownerId: person?.id, conversationId: meOpen ? undefined : chat.target?.id };
	const unread = useMemo(() => {
		const label = (mark: { count: number }) =>
			mark.count ? t("messages.unread", { count: mark.count }) : t("messages.unreadMuted");
		const { ai, people } = unreadMarks;
		return {
			...(ai.count || ai.dot ? { ai: { ...ai, label: label(ai) } } : {}),
			...(people.count || people.dot ? { people: { ...people, label: label(people) } } : {}),
		};
	}, [unreadMarks, t]);
	return (
		<ComposerQuoteContext value={chat.quote}>
			<AskMainBotProvider value={preset.ask}>
				<MeetingPanelProvider value={recordingSurface.panel} pending={meeting.live.pendingRecordings}>
					<SidePanelProvider value={sideControls}>
						<AppShell
							tab={{
								current: tab,
								onSelect: (id) => (meOpen && id === tab ? navigation.back(tabLocation) : tabs.go(tabPath(id))),
								labels: frameTabLabels(t),
								ariaLabel: t("nav.tabs"),
								unread,
								mobileBot: {
									label: t("nav.ai"),
									active: mobileBot,
									icon: <BotTabAvatar bot={bot} unreadCount={unread.ai?.count} muted={unread.ai?.dot} />,
									onSelect: () => tabs.go(MAIN_BOT_PATH),
								},
							}}
							desktop={desktop}
							renderAvatar={(size) => <Avatar name={person?.displayName ?? "?"} src={person?.avatarUrl} size={size} />}
							meLabel={t("nav.me")}
							settingsLabel={t("nav.settings")}
							updateAction={<UpdateReadyButton />}
							inviteAction={<InviteRailButton section={section} onOpen={navigation.open} />}
							onOpenMe={() => navigation.open(splitMe ? meEntry : "/me")}
							meOpen={meOpen}
							me={me}
							sidebar={{
								label: t("sidebar.label"),
								content: (close) => (
									<PhoneSidebarContent
										close={close}
										go={tabs.go}
										onOpenMe={() => navigation.open("/me")}
										avatar={<Avatar name={person?.displayName ?? "?"} src={person?.avatarUrl} size={32} />}
										meLabel={t("nav.me")}
									/>
								),
							}}
							side={side}
							onBack={meOpen ? back : (contactScreens.onBack ?? back)}
							backLabel={t(visitsRoute ? "visits.incomingBack" : "app.back")}
							showContentBack={
								showsMemoryBack(memoryView) || visitsRoute || (peopleContacts && Boolean(contactScreens.onBack))
							}
							list={list ? deferred(list) : null}
							content={
								chatTab ? (
									<FileDropZone
										key={conversation?.id}
										onFiles={draft.addFiles}
										disabled={
											!conversation ||
											conversation.kind === "system" ||
											!draft.loaded ||
											draft.sending ||
											meOpen ||
											composerKind === null
										}
									>
										{deferred(content)}
									</FileDropZone>
								) : (
									content && deferred(content)
								)
							}
							detailOpen={detailOpen}
							workspaceContentAvailable={workspaceContentAvailable}
							composer={preset.drawerOpen ? null : dock}
							composerAttachmentOpen={composerAttachmentOpen}
							status={preset.drawerOpen ? null : recordingSurface.status}
							workViews={<AppWorkViews {...workViewsContext} open={layers.open} />}
							titlebarInset={isMacDesktopShell()}
							brand={<Logo size={32} title="Yonder" />}
							labels={{ showList: t("nav.showList"), hideList: t("nav.hideList"), resizeList: t("nav.resizeList") }}
							locationKey={segmentRoot ? tabPath(tab) : (tabLocation.split(/[?#]/)[0] ?? tabPath(tab))}
							onModeChange={setLayoutMode}
							onSideCoverChange={setSideCover}
						/>
						<BotPresetOverlay
							preset={preset}
							title={bot?.displayName ?? ""}
							conversationId={conversation?.id ?? null}
							disconnected={disconnected}
							status={preset.drawerOpen ? recordingSurface.status : null}
						>
							{composer}
						</BotPresetOverlay>
						<UpdateTopNotice
							recording={Boolean(meeting.recorder.state.activeId || meeting.shortVoiceActive)}
							shortVoice={meeting.shortVoiceActive}
							busy={() => !meeting.recorder.ready || meeting.recorder.busy || draft.sending || isDirty()}
							persist={draft.preserveBeforeReload}
						/>
						{recordingSurface.endConfirm}
						{discardDialog}
						<DetailDiscardDialog layers={layers} mode={layoutMode ?? "mobile"} desktop={desktop} />
						<FrameEffects conversationId={chatTab && conversation ? conversation.id : null} />
						<MessageNotifications
							key={person?.id}
							personId={person?.id}
							conversationId={chatTab && conversation ? conversation.id : null}
							isChatConversation={(id) => items?.some((item) => item.id === id) ?? false}
							onOpen={(id, itemId) => tabs.go(notificationDestination(id, itemId, primary?.id))}
						/>
					</SidePanelProvider>
				</MeetingPanelProvider>
			</AskMainBotProvider>
		</ComposerQuoteContext>
	);
}
