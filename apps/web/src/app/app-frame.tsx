import { InviteRailButton, isMeSection, MeList } from "@yonder/feature-me";
import type { ServerEvent } from "@yonder/protocol";
import { Avatar, Logo } from "@yonder/ui-components";
import { useBot, useContacts, useConversations, useData, usePerson, useSkills } from "@yonder/ui-data";
import type { LayoutMode } from "@yonder/ui-shell";
import {
	AppShell,
	BOT_VISITS,
	BOT_VISITS_PATH,
	locate,
	MAIN_CONVERSATION,
	SidePanelProvider,
	tabPath,
} from "@yonder/ui-shell";
import type { ReactNode } from "react";
import { Suspense, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { useLocalFilesAdapter } from "../lib/local-files.ts";
import { isDesktopExperience, isMacDesktopShell } from "../lib/platform.ts";
import { messageListUnread, primaryConversation, selectedConversation } from "../pages/conversation-presentation.tsx";
import { readMemoryView, showsMemoryBack } from "../pages/memory/memory-view.ts";
import { ConversationPage, MessagesList } from "../pages/messages-page.tsx";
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
import { FileDropZone } from "./file-drop-zone.tsx";
import { chatDockFor, frameTabLabels } from "./frame-chrome.tsx";
import { FrameComposer } from "./frame-composer.tsx";
import { FrameEffects } from "./frame-effects.tsx";
import { MemoryList, MemoryPage, SettingsRoutePage, TaskPage, TasksList } from "./lazy-tabs.ts";
import { MeetingPanelProvider, useRecordingCover, useRecordingInFrame } from "./meeting-recording-host.tsx";
import { eligibleMeetingTarget, openMeetingSource } from "./meeting-recording-surface.tsx";
import { MessageNotifications, notificationDestination } from "./message-notifications.tsx";
import { settingsPagePaths } from "./settings-navigation.ts";
import { DetailDiscardDialog, useSideStack } from "./side-panel.tsx";
import { BotPresetOverlay } from "./task-bot-drawer.tsx";
import { useContactAdded } from "./use-contact-added.ts";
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
	const [sideCover, setSideCover] = useState(false);
	const [composerAttachmentOpen, setComposerAttachmentOpen] = useState(false);
	const [chatOpen, setChatOpen] = useState(0);
	const phone = !desktop && (layoutMode === "mobile" || layoutMode === null);
	const previousLocation = useRef("/messages");
	const located = locate(location.pathname);
	const meOpen = located !== null && located.tab === null;
	const path = `${location.pathname}${location.search}${location.hash}`;
	useEffect(() => {
		if (located?.tab) previousLocation.current = path;
	}, [located?.tab, path]);
	const settingsState = location.state as PageNavigationState | null;
	const remembered = settingsState?.tabLocation;
	const tabLocation = meOpen ? remembered || previousLocation.current : path;
	const base = meOpen ? locate(tabLocation.split(/[?#]/)[0] ?? "/messages") : located;
	const tab = base?.tab ?? "messages";
	const [openedDetail = null, subSelection = null] = base?.detail ?? [];
	const visitsRoute = tab === "messages" && openedDetail === BOT_VISITS;
	const visitFolder = visitsRoute && !subSelection;
	const lastMessage = useLastDesktopMessage(
		person?.id,
		desktop && tab === "messages" && !visitsRoute ? openedDetail : null,
		conversations.data?.items,
	);
	const selection =
		(visitsRoute ? (subSelection ?? BOT_VISITS) : openedDetail) ??
		(desktop && layoutMode === "wide" && tab === "messages" ? lastMessage : null);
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
	const messageSelection = tab === "messages" ? selection : null;
	const requestId = tab === "contacts" && openedDetail === "requests" ? subSelection : null;
	const contactHandle = tab === "contacts" && !requestId ? selection : null;
	const contactConversation = directConversationFor(contactHandle, contacts.data?.items, conversations.data?.items);
	const conversation =
		tab === "contacts"
			? contactConversation
			: selectedConversation(conversations.data?.items, messageSelection, bot?.id, visitsRoute);
	const watchingVisit = conversation?.visit?.role === "host";
	const taskSelection = tab === "tasks" && selection !== "scheduled" ? selection : null;
	const chat = useFrameChat({
		personId: person?.id,
		conversation,
		task: taskSelection,
		onCreated: (id) => {
			if (navigation.current() === "/tasks/new") navigate(`/tasks/${encodeURIComponent(id)}`, { replace: true });
		},
	});
	const { draft, compact } = chat;
	const primary = primaryConversation(conversations.data?.items, bot?.id);
	const messagesUnread = messageListUnread(conversations.data?.items, primary?.id, phone);
	const mainBot = tab === "messages" && !visitsRoute && (selection === MAIN_CONVERSATION || selection === primary?.id);
	const mobileBot = phone && mainBot;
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
		tab === "messages" || (tab === "contacts" && Boolean(conversation)),
	);
	const {
		modelDirty,
		setBotDirty,
		setMemoryDirty,
		isDirty,
		dialog: discardDialog,
	} = useModelDirtyGuard(layoutMode ?? "mobile", desktop, layers);
	const removedConversation = (conversationId: string | undefined) => {
		if (!conversationId) return false;
		layers.removeConversation(conversationId);
		const current = navigation.current();
		const open = locate(current);
		const inContacts = !meOpen && current === location.pathname && contactConversation?.id === conversationId;
		if (inContacts) (desktop ? navigation.replace : navigation.back)("/contacts");
		if (open?.tab === "messages" && open.detail.includes(conversationId)) navigation.back("/messages");
		return inContacts;
	};
	const handleRemoval = useEffectEvent((event: ServerEvent) => {
		if (event.type === "conversation.removed") removedConversation(event.conversationId);
		if (
			event.type === "member.removed" &&
			contactConversation?.members.some((peer) => peer.memberId === event.memberId)
		)
			removedConversation(contactConversation.id);
	});
	useEffect(() => realtime.subscribeEvents((event) => handleRemoval(event)), [realtime]);
	const preset = useTaskPreset({
		person,
		primary,
		conversation: taskSelection ? undefined : conversation,
		draft,
		open: navigation.open,
		mobile: phone && !taskSelection,
		path: location.pathname,
	});
	const memoryView = readMemoryView(tab === "memory" ? selection : null, subSelection);
	const primaryResource =
		taskSelection && taskSelection !== "new"
			? `task:${taskSelection}`
			: memoryView.kind === "file"
				? `memory:${memoryView.path}`
				: null;
	const sideControls = useMemo(() => ({ ...layers.controls, primaryResource }), [layers.controls, primaryResource]);
	const segmentRoot = tab === "tasks" && selection === "scheduled";
	const detailOpen = selection !== null && !segmentRoot;
	const { surface: recordingSurface } = useRecordingInFrame({
		layers,
		ownerId: person?.id ?? null,
		foregroundConversationId:
			!meOpen && detailOpen && !preset.drawerOpen && tab === "messages" ? conversation?.id : undefined,
		target: primaryRecordingTarget?.id,
		session: meeting,
		showSource: (target) =>
			openMeetingSource(detailOpen ? conversation?.id : undefined, target.id, primary?.id, tabs.go),
		onSendMessage: (text) => chat.sendText(text),
	});
	const { side, openMember, botSettings, openConversationActions } = useSideStack({
		layers,
		settings: meOpen,
		currentConversation: conversation,
		conversations: conversations.data?.items,
		personId: person?.id,
		defaultBot: bot,
		contacts: contacts.data?.items,
		recordingCover: useRecordingCover(),
		onRecordingCollapse: recordingSurface.collapse,
		botStatusCover: layoutMode !== "wide",
		onBotDeleted: removedConversation,
		onLeftGroup: (id) => {
			if (conversation?.id === id) navigation.back("/messages");
		},
	});
	const back = useFrameBack({ navigation, tabs, tab, tabLocation, splitMe, search: location.search });
	const contactScreens = useContactScreens(contactHandle, requestId, contacts.data?.items, navigation);
	const { list, content } = base ? screensFor() : { list: null, content: <NotFoundPage /> };
	const me = meOpen
		? {
				list: <MeList current={section} onOpen={(id) => navigation.open(`/me/${id}`)} />,
				pages: settingsPagePaths(settingsDetail, settingsState?.channelOriginBotId).map((key) => ({
					key,
					content: deferred(mePage(key)),
				})),
				onClose: () => navigation.back(tabLocation),
				closeLabel: t("app.close"),
			}
		: undefined;
	function deferred(content: ReactNode): ReactNode {
		return (
			<ChunkBoundary resetKey={path}>
				<Suspense fallback={null}>{content}</Suspense>
			</ChunkBoundary>
		);
	}
	function mePage(pagePath: string): ReactNode {
		return (
			<SettingsRoutePage
				key={pagePath.startsWith("/me/models/") ? location.key : pagePath}
				path={pagePath}
				onOpen={navigation.open}
				onBack={navigation.back}
				onBotDirtyChange={setBotDirty}
				onBotDeleted={removedConversation}
				legacy={{
					localFiles,
					onModelDirtyChange: (dirty) => {
						modelDirty.current = dirty;
					},
				}}
			/>
		);
	}
	function screensFor(): { list: ReactNode | null; content: ReactNode } {
		switch (tab) {
			case "messages": {
				const messageList = (incoming = false) => (
					<MessagesList
						current={selection}
						contacts={contacts.data?.items}
						incoming={incoming}
						visitsSelected={visitsRoute || watchingVisit}
						acceptImageDrop={desktop && !incoming && !meOpen}
						onOpenVisits={() => (visitsRoute ? !visitFolder && back() : tabs.go(BOT_VISITS_PATH))}
						onOpen={(id, drop) => {
							if (drop) chat.queueImageDrop(drop);
							setChatOpen((previous) => previous + 1);
							tabs.go(`${incoming ? BOT_VISITS_PATH : "/messages"}/${encodeURIComponent(id)}`);
						}}
						onOpenMeetings={() => recordingSurface.start(primary)}
					/>
				);
				return {
					list: mobileBot ? null : messageList(),
					content: visitFolder ? (
						messageList(true)
					) : visitsRoute && !conversation && conversations.data ? (
						<NotFoundPage />
					) : (
						<ConversationPage
							key={`${selection ? (conversation?.id ?? "") : ""}:${chatOpen}`}
							conversationId={selection ? (conversation?.id ?? null) : null}
							disconnected={disconnected}
							mainBotHome={mainBot}
							contacts={contacts.data?.items}
							readActive={!meOpen && !sideCover && !preset.drawerOpen}
							onOpenMeeting={(id) => navigation.open(`/tasks/${encodeURIComponent(id)}`)}
							onOpenMember={openMember}
							botSettings={botSettings}
							onOpenConversationActions={openConversationActions}
							onMention={draft.loaded ? (id, name) => mentionInDraft(draft, id, name) : undefined}
							onOpenGroup={() => {
								if (conversation?.kind === "group") layers.open({ kind: "group", conversationId: conversation.id });
							}}
						/>
					),
				};
			}
			case "tasks":
				return {
					list: (
						<TasksList
							scheduled={selection === "scheduled"}
							selectedItemId={desktop ? taskSelection : null}
							onChange={(value) => navigation.open(value ? "/tasks/scheduled" : "/tasks")}
							onOpenItem={(id) => navigation.open(`/tasks/${encodeURIComponent(id)}`)}
							onAddItem={preset.addItem}
							onAddGoal={preset.addGoal}
						/>
					),
					content: (
						<TaskPage
							taskId={taskSelection}
							session={chat.itemSession}
							disconnected={disconnected}
							readActive={!meOpen && !sideCover}
							onOpenConversation={(id) => navigation.open(`/messages/${encodeURIComponent(id)}`)}
						/>
					),
				};
			case "memory":
				return {
					list: <MemoryList view={memoryView} />,
					content: <MemoryPage view={memoryView} onFileDirtyChange={setMemoryDirty} />,
				};
			case "contacts":
				if (contactConversation)
					return {
						...contactScreens,
						content: (
							<ConversationPage
								key={contactConversation.id}
								conversationId={contactConversation.id}
								disconnected={disconnected}
								contacts={contacts.data?.items}
								readActive={!meOpen && !sideCover && !preset.drawerOpen}
								onOpenMember={openMember}
								botSettings={botSettings}
								onOpenConversationActions={openConversationActions}
								onMention={draft.loaded ? (id, name) => mentionInDraft(draft, id, name) : undefined}
							/>
						),
					};
				return side.expanded && selection === null ? { ...contactScreens, content: null } : contactScreens;
		}
	}
	const composer = chat.localTask ? null : (
		<FrameComposer
			draft={draft}
			chat={chat}
			compact={compact}
			microphoneOccupied={Boolean(meeting.active || meeting.interrupted || meeting.recorder.busy)}
			onVoiceActivityChange={meeting.setShortVoiceActive}
			recipientName={
				(taskSelection || tab === "messages" || contactConversation ? chat.recipientName : undefined) ??
				bot?.displayName ??
				null
			}
			mobilePicker={!desktop}
			onAttachmentPanelChange={mobileBot && !preset.drawerOpen ? setComposerAttachmentOpen : undefined}
			onMeeting={recordingConversation ? () => recordingSurface.start(recordingConversation) : undefined}
			disconnected={disconnected}
			sendOnEnter={desktop}
			skills={skills.data?.items}
			contacts={contacts.data?.items}
			bot={bot}
			tab={tab}
			personId={person?.id}
			taskSelection={taskSelection}
			conversation={conversation}
			selection={selection}
			api={api}
			drawerOpen={preset.drawerOpen}
			onNavigate={tabs.go}
		/>
	);
	const showChatDock = (tab === "messages" || Boolean(contactConversation)) && !visitsRoute && !watchingVisit;
	const dock = chatDockFor(composer, Boolean(taskSelection), showChatDock, conversation);
	const chatVisible = !meOpen && dock === composer && Boolean(chat.target || taskSelection === "new");
	useReconnectNotice(disconnected, chatVisible, person?.id);
	const workViewsContext = { ownerId: person?.id, conversationId: meOpen ? undefined : chat.target?.id };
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
								messagesUnread: {
									...messagesUnread,
									label: messagesUnread.count
										? t("messages.unread", { count: messagesUnread.count })
										: t("messages.unreadMuted"),
								},
								mobileBot: {
									label: bot?.selectedNickname || bot?.displayName || t("nav.mainBot"),
									active: mobileBot,
									icon: <BotTabAvatar bot={bot} unreadCount={primary?.unreadCount} muted={primary?.muted} />,
									onSelect: () => tabs.go(MAIN_BOT_PATH),
								},
							}}
							desktop={desktop}
							renderAvatar={(size) => <Avatar name={person?.displayName ?? "?"} src={person?.avatarUrl} size={size} />}
							personName={person?.displayName ?? ""}
							meLabel={t("nav.me")}
							settingsLabel={t("nav.settings")}
							updateAction={<UpdateReadyButton />}
							inviteAction={<InviteRailButton section={section} onOpen={navigation.open} />}
							onOpenMe={() => navigation.open(splitMe ? meEntry : "/me")}
							meOpen={meOpen}
							me={me}
							side={side}
							onBack={meOpen ? back : (contactScreens.onBack ?? back)}
							backLabel={t(visitsRoute && !visitFolder ? "visits.incomingBack" : "app.back")}
							showContentBack={
								showsMemoryBack(memoryView) || (visitsRoute && !visitFolder) || Boolean(contactScreens.onBack)
							}
							onListFold={!openedDetail ? () => tabs.go(`/messages/${encodeURIComponent(lastMessage)}`) : undefined}
							list={list ? deferred(list) : null}
							content={
								tab === "messages" ? (
									<FileDropZone
										key={conversation?.id}
										onFiles={draft.addFiles}
										disabled={
											!conversation || conversation.kind === "system" || !draft.loaded || draft.sending || meOpen
										}
									>
										{deferred(content)}
									</FileDropZone>
								) : (
									deferred(content)
								)
							}
							detailOpen={detailOpen}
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
						<FrameEffects conversationId={tab === "messages" && conversation ? conversation.id : null} />
						<MessageNotifications
							key={person?.id}
							personId={person?.id}
							conversationId={tab === "messages" && conversation ? conversation.id : null}
							isChatConversation={(id) => conversations.data?.items.some((item) => item.id === id) ?? false}
							onOpen={(id, itemId) => tabs.go(notificationDestination(id, itemId, primary?.id))}
						/>
					</SidePanelProvider>
				</MeetingPanelProvider>
			</AskMainBotProvider>
		</ComposerQuoteContext>
	);
}
