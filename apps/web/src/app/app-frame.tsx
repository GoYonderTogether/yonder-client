import { aiUnread } from "@yonder/chat-model";
import { Logo } from "@yonder/ui-components";
import { useBot, useContacts, useConversations, useData, usePerson, useSkills, useUnreadItems } from "@yonder/ui-data";
import type { LayoutMode } from "@yonder/ui-shell";
import { AppShell, BOT_VISITS, locate, MAIN_CONVERSATION, SidePanelProvider, tabPath } from "@yonder/ui-shell";
import type { ReactNode } from "react";
import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { InviteRailButton, isMeSection } from "../features/me/index.ts";
import { MeetingPanelProvider, useRecordingInFrame } from "../features/meetings/meeting-recording-host.tsx";
import { eligibleMeetingTarget, openMeetingSource } from "../features/meetings/meeting-recording-surface.tsx";
import { useRecordingBot } from "../features/meetings/recording-bot.ts";
import { useLocalFilesAdapter, useLocalFilesContext } from "../lib/local-files.ts";
import { isDesktopExperience, isMacDesktopShell } from "../lib/platform.ts";
import { conversationPeer, primaryConversation, selectedConversation } from "../pages/conversation-presentation.tsx";
import { readMemoryView, showsMemoryBack } from "../pages/memory/memory-view.ts";
import { ConversationPage } from "../pages/messages-page.tsx";
import { NotFoundPage } from "../pages/not-found-page.tsx";
import { BotTabAvatar, BotTabWork } from "../pages/unread-badge.tsx";
import { UpdateReadyButton } from "../updates/ready-button.tsx";
import { UpdateTopNotice } from "../updates/top-notice.tsx";
import { useReconnectNotice } from "./app-notice.tsx";
import { AppWorkViews } from "./app-work-views.tsx";
import { AskMainBotProvider } from "./ask-main-bot.tsx";
import { BotDockPicker } from "./bot-dock-picker.tsx";
import { ChunkBoundary } from "./chunk-boundary.tsx";
import { mentionInDraft } from "./completion/mention-in-draft.ts";
import { ComposerQuoteContext } from "./composer-quote.tsx";
import { AI_PATH, conversationPath } from "./conversation-path.ts";
import { FileDropZone } from "./file-drop-zone.tsx";
import { chatDockFor, frameTabLabels } from "./frame-chrome.tsx";
import { FrameComposer } from "./frame-composer.tsx";
import { FrameEffects } from "./frame-effects.tsx";
import { frameMeStack } from "./frame-me-stack.tsx";
import { frameScreens } from "./frame-screens/index.tsx";
import { MessageNotifications, notificationDestination } from "./message-notifications.tsx";
import { ProductLinkContext, useProductLinks } from "./product-links.ts";
import { ReadingSourceProvider } from "./reading-source.tsx";
import { DetailDiscardDialog, useSideStack } from "./side-panel.tsx";
import { BotPresetOverlay } from "./task-bot-drawer.tsx";
import { BotChoicesProvider } from "./use-bot-choices.tsx";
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
	return (
		<ReadingSourceProvider>
			<Frame />
		</ReadingSourceProvider>
	);
}

function Frame() {
	const localFiles = useLocalFilesAdapter();
	const localContext = useLocalFilesContext();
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
	const { data: unreadItems } = useUnreadItems();
	const visitsRoute = tab === "ai" && openedDetail === BOT_VISITS;
	const visitFolder = visitsRoute && !subSelection;
	const selection = visitsRoute ? (subSelection ?? BOT_VISITS) : openedDetail;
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
	const meEntry = useMeEntry(storage, person?.id, section);
	const splitMe = desktop && layoutMode === "wide";
	useEffect(() => {
		if (splitMe && meOpen && !first && person) {
			navigate(meEntry, { replace: true, state: location.state });
		}
	}, [splitMe, meOpen, first, person, meEntry, navigate, location.state]);
	const navigation = usePageNavigation(tabLocation);
	const aiSelection = tab === "ai" ? (visitsRoute ? subSelection : openedDetail) : lastAi;
	const aiConversation = selectedConversation(items, aiSelection, bot?.id, visitsRoute);
	const ownBotChat =
		aiConversation && (visitsRoute || classify(aiConversation) === "own-bot") ? aiConversation : undefined;
	const conversation = ownBotChat;
	const watchingVisit = tab === "ai" && conversation?.visit?.role === "host";
	const chatTab = tab === "ai";
	const taskSelection = tab === "tasks" && selection !== "scheduled" ? selection : null;
	const composerKind = taskSelection ? "item" : visitsRoute || watchingVisit ? null : "ai";
	const sheetEditor = useRef<HTMLTextAreaElement>(null);
	const chat = useFrameChat({
		localContext,
		meeting,
		personId: person?.id,
		conversation,
		task: taskSelection,
		onCreated: (id) => {
			if (navigation.current() === "/tasks/new") navigate(`/tasks/${encodeURIComponent(id)}`, { replace: true });
		},
	});
	const { draft } = chat;
	const primary = primaryConversation(items, bot?.id);
	const productLinks = useProductLinks(tabLocation, bot?.id, (id) => {
		const item = items?.find((entry) => entry.id === id);
		if (!item || classify(item) !== "own-bot") return;
		return item.id === primary?.id ? "/ai" : `/ai/${encodeURIComponent(item.id)}`;
	});
	const mobileBot = phone && tab === "ai" && !visitsRoute;
	const activePeer =
		mobileBot && conversation?.kind === "direct" ? conversationPeer(conversation, person?.id) : undefined;
	const [botWorking, setBotWorking] = useState(false);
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
	const removedConversation = useConversationRemoval({
		layers,
		navigation,
		pathname: location.pathname,
		meOpen,
		desktop,
		contactConversation: undefined,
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
		drawerTarget: conversation ? conversationPath(conversation, groupsContext) : AI_PATH,
		onAi: tab === "ai",
	});
	const pageConversation = aiDockHere && !chatTab ? conversation : undefined;
	const historyVisible =
		!meOpen && !!pageConversation && (phone ? preset.drawerOpen : layers.expanded && layers.active === "ai-panel");
	const history = pageConversation ? (
		<ConversationPage
			key={pageConversation.id}
			conversationId={pageConversation.id}
			disconnected={disconnected}
			contacts={contacts.data?.items}
			mainBotHome={phone}
			readActive={historyVisible}
		/>
	) : null;
	const primaryResource =
		taskSelection && taskSelection !== "new"
			? `task:${taskSelection}`
			: memoryView.kind === "file"
				? `memory:${memoryView.path}`
				: null;
	const sideControls = useMemo(() => ({ ...layers.controls, primaryResource }), [layers.controls, primaryResource]);
	const segmentRoot = tab === "tasks" && selection === "scheduled";
	const detailOpen = tab === "ai" || tab === "ideas" ? false : selection !== null && !segmentRoot;
	const recordingBot = useRecordingBot(meeting.active, items, groupsContext);
	const { surface: recordingSurface } = useRecordingInFrame({
		layers,
		ownerId: person?.id ?? null,
		foregroundConversationId: !meOpen && chatTab && !preset.drawerOpen ? conversation?.id : undefined,
		target: primaryRecordingTarget?.id,
		session: { ...meeting, recordingBot },
		showSource: (target) =>
			openMeetingSource(
				!meOpen && chatTab && !preset.drawerOpen ? conversation?.id : undefined,
				target.id,
				primary?.id,
				tabs.go,
			),
	});
	const listening = recordingSurface.listeningConversationId;
	const { side, openMember, openHandle, botSettings } = useSideStack({
		layers,
		settings: meOpen,
		// The workspace composer may use a Bot even when no chat is foregrounded.
		currentConversation: chatTab ? conversation : undefined,
		history,
		personId: person?.id,
		defaultBot: bot,
		contacts: contacts.data?.items,
		recordingCover: recordingSurface.cover,
		onRecordingCollapse: recordingSurface.collapse,
		botStatusMode: desktop ? "manual" : layoutMode === "wide" ? "inline" : "cover",
		onBotDeleted: removedConversation,
		onLeftGroup: (id) => {
			if (conversation?.id === id) navigation.back(AI_PATH);
		},
	});
	const back = useFrameBack({ navigation, tabs, tab, tabLocation, splitMe, search: location.search });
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
				onOpenChat: () => setChatOpen((previous) => previous + 1),
				onOpenMeetings: primaryRecordingTarget ? () => recordingSurface.start(primaryRecordingTarget) : undefined,
				onOpenMember: openMember,
				onOpenHandle: openHandle,
				botSettings,
				onMention: draft.loaded ? (id, name) => mentionInDraft(draft, id, name) : undefined,
				onMemoryDirty: setMemoryDirty,
			})
		: { list: null, content: <NotFoundPage /> };
	// Memory has a real wide-screen timeline.
	const workspaceContentAvailable = Boolean(content) && (tab === "memory" || detailOpen);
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
	function showHistory(focus = false) {
		if (!pageConversation) return;
		const editor = chat.editorRef.current;
		if (historyVisible) {
			if (focus) editor?.focus({ preventScroll: true });
			return;
		}
		const open = () => {
			if (phone) preset.openSheet();
			else layers.open({ kind: "ai" });
		};
		if (!focus) return open();
		// The sheet moves the editor. Keep focus inside this tap for the iOS keyboard.
		flushSync(open);
		const next = phone ? sheetEditor.current : chat.editorRef.current;
		next?.focus({ preventScroll: true });
		if (editor && next && next !== editor && next.value === editor.value)
			next.setSelectionRange(editor.selectionStart, editor.selectionEnd);
	}
	const composer =
		chat.localTask || composerKind === null ? null : (
			<FrameComposer
				chat={chat}
				microphoneOccupied={Boolean(meeting.active || meeting.interrupted || meeting.recorder.busy)}
				onVoiceActivityChange={meeting.setShortVoiceActive}
				mobilePicker={!desktop}
				onAttachmentPanelChange={mobileBot && !preset.drawerOpen ? setComposerAttachmentOpen : undefined}
				onMeeting={recordingConversation ? () => recordingSurface.start(recordingConversation) : undefined}
				disconnected={disconnected}
				skills={skills.data?.items}
				contacts={contacts.data?.items}
				bot={bot}
				personId={person?.id}
				taskSelection={taskSelection}
				api={api}
				sheetEditor={preset.drawerOpen ? sheetEditor : undefined}
				onShowHistory={pageConversation ? showHistory : undefined}
			/>
		);
	const dock =
		composerKind === null ? null : chatDockFor(composer, composerKind === "item", Boolean(conversation), conversation);
	const chatVisible = !meOpen && dock === composer && Boolean(chat.target || taskSelection === "new");
	// Every signed-in page reports an outage once; the conversation pane also marks its live replies.
	useReconnectNotice(disconnected, chatVisible, person?.id, { page: true });
	const workViewsContext = { ownerId: person?.id, conversationId: meOpen ? undefined : chat.target?.id };
	const openConversationId =
		historyVisible || (chatTab && !visitFolder && !meOpen && !sideCover && !preset.drawerOpen)
			? conversation?.id
			: undefined;
	const activeItemId = !meOpen && !sideCover ? taskSelection : null;
	const watchedConversationId =
		openConversationId ?? (activeItemId ? chat.itemSession.data?.conversation.id : undefined);
	const unread = useMemo(() => {
		const label = (mark: { count: number }) =>
			mark.count ? t("messages.unread", { count: mark.count }) : t("messages.unreadMuted");
		const ai = openConversationId
			? aiUnread(
					items?.filter(({ id }) => id !== openConversationId),
					groupsContext,
				)
			: unreadMarks.ai;
		let tasks = 0;
		for (const [id, count] of unreadItems ?? []) if (id !== activeItemId) tasks += count;
		return {
			...(ai.count || ai.dot ? { ai: { ...ai, label: label(ai) } } : {}),
			...(tasks ? { tasks: { count: tasks, label: label({ count: tasks }) } } : {}),
		};
	}, [activeItemId, groupsContext, items, unreadItems, unreadMarks, openConversationId, t]);
	const frame = (
		<ComposerQuoteContext value={chat.quote}>
			<AskMainBotProvider value={preset.ask}>
				<MeetingPanelProvider
					value={recordingSurface.panel}
					pending={meeting.live.pendingRecordings}
					listeningConversationId={recordingSurface.listeningConversationId}
				>
					<SidePanelProvider value={sideControls}>
						<BotChoicesProvider groups={groups} mode={layoutMode ?? "mobile"}>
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
										picker:
											mobileBot && !meOpen
												? (close) => <BotDockPicker current={activePeer?.memberId ?? bot?.id} close={close} />
												: undefined,
										icon: (
											<BotTabAvatar
												bot={activePeer?.kind === "bot" ? activePeer : bot}
												listening={!!listening && listening === (activePeer ? conversation?.id : primary?.id)}
												working={mobileBot && botWorking}
												unreadCount={unread.ai?.count}
												muted={unread.ai?.dot}
											/>
										),
										onSelect: () => tabs.go(MAIN_BOT_PATH),
									},
								}}
								desktop={desktop}
								meLabel={t("nav.me")}
								settingsLabel={t("nav.settings")}
								updateAction={<UpdateReadyButton />}
								inviteAction={<InviteRailButton section={section} onOpen={navigation.open} />}
								onOpenMe={() => navigation.open(splitMe ? meEntry : "/me")}
								meOpen={meOpen}
								me={me}
								side={side}
								onBack={back}
								backLabel={t(visitsRoute ? "visits.incomingBack" : "app.back")}
								showContentBack={showsMemoryBack(memoryView) || visitsRoute}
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
											<BotTabWork value={mobileBot ? setBotWorking : undefined}>{deferred(content)}</BotTabWork>
										</FileDropZone>
									) : (
										content && deferred(content)
									)
								}
								detailOpen={detailOpen}
								workspaceContentAvailable={workspaceContentAvailable}
								composer={preset.drawerOpen ? null : dock}
								composerAttachmentOpen={composerAttachmentOpen}
								headerStatus={!preset.drawerOpen && recordingSurface.recordingPresent ? recordingSurface.status : null}
								status={!preset.drawerOpen && !recordingSurface.recordingPresent ? recordingSurface.status : null}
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
								title={chat.recipientName ?? bot?.displayName ?? ""}
								history={history}
								status={preset.drawerOpen ? recordingSurface.status : null}
							>
								{composer}
							</BotPresetOverlay>
							<UpdateTopNotice
								context={localContext}
								draft={draft.reloadSnapshot}
								recordingInfo={
									meeting.active
										? {
												id: meeting.active.id,
												title: meeting.active.title,
												paused: Boolean(meeting.recorder.state.paused),
											}
										: undefined
								}
								recording={Boolean(meeting.recorder.state.activeId || meeting.shortVoiceActive)}
								shortVoice={meeting.shortVoiceActive}
								busy={() => !meeting.recorder.ready || meeting.recorder.busy || draft.sending || isDirty()}
								persist={draft.preserveBeforeReload}
							/>
							{recordingSurface.endConfirm}
							{discardDialog}
							<DetailDiscardDialog layers={layers} mode={layoutMode ?? "mobile"} desktop={desktop} />
							<FrameEffects conversationId={watchedConversationId ?? null} />
							<MessageNotifications
								key={person?.id}
								personId={person?.id}
								conversationId={watchedConversationId ?? null}
								profileFor={(id, chatId) =>
									contacts.data?.items.find((member) => member.id === id) ??
									items?.find((entry) => entry.id === chatId)?.members.find((member) => member.memberId === id)
								}
								onOpen={(id, itemId) => {
									const target = items?.find((entry) => entry.id === id);
									tabs.go(
										!itemId && target
											? conversationPath(target, groupsContext)
											: notificationDestination(id, itemId, primary?.id),
									);
								}}
							/>
						</BotChoicesProvider>
					</SidePanelProvider>
				</MeetingPanelProvider>
			</AskMainBotProvider>
		</ComposerQuoteContext>
	);
	return <ProductLinkContext value={productLinks}>{frame}</ProductLinkContext>;
}
