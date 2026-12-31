import { aiUnread, peopleUnread } from "@yonder/chat-model";
import { useFriendRequests } from "@yonder/ui-data";
import { tabPath } from "@yonder/ui-shell";
import { type ReactNode, Suspense, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { InviteRailButton } from "../features/me/index.ts";
import { isForeground, subscribeForeground } from "../lib/foreground.ts";
import { setNativeActiveConversation, setNativeIosBadgeCount } from "../lib/native-notifications.ts";
import { pendingRequestCount } from "../pages/friend-requests.tsx";
import { NotFoundPage } from "../pages/not-found-page.tsx";
import { BotTabAvatar, BotTabWork } from "../pages/unread-badge.tsx";
import { UpdateReadyButton } from "../updates/ready-button.tsx";
import { useReconnectNotice } from "./app-notice.tsx";
import { BotDockPicker } from "./bot-dock-picker.tsx";
import { ChunkBoundary } from "./chunk-boundary.tsx";
import { mentionInDraft } from "./completion/mention-in-draft.ts";
import {
	AI_PATH,
	conversationPath,
	isVisiblePeopleConversation,
	PEOPLE_CONTACTS_PATH,
	PEOPLE_ENABLED,
	PEOPLE_PATH,
} from "./conversation-path.ts";
import { FileDropZone } from "./file-drop-zone.tsx";
import { ReturnToActivity, useActivityReturn } from "./focus-return.ts";
import { frameTabLabels } from "./frame-chrome.tsx";
import { FrameEffects } from "./frame-effects.tsx";
import { frameMeStack } from "./frame-me-stack.tsx";
import type { FrameMeetingDockState } from "./frame-meeting-dock.tsx";
import { type FrameNavigationState, MAIN_BOT_PATH } from "./frame-navigation-provider.tsx";
import { frameScreens } from "./frame-screens/index.tsx";
import { MessageNotifications, notificationDestination } from "./message-notifications.tsx";
import { useSideStack } from "./side-panel.tsx";
import { BotChoicesProvider } from "./use-bot-choices.tsx";
import { useExternalLinks } from "./use-external-links.ts";

export function useFrameBridge(
	nav: FrameNavigationState,
	dock: FrameMeetingDockState,
	botWorking: boolean,
	setBotWorking: (working: boolean) => void,
) {
	const { t } = useTranslation();
	useExternalLinks();

	function deferred(content: ReactNode): ReactNode {
		return (
			<ChunkBoundary resetKey={nav.path}>
				<Suspense fallback={null}>{content}</Suspense>
			</ChunkBoundary>
		);
	}

	const { side, openMember, botSettings } = useSideStack({
		layers: nav.layers,
		disconnected: nav.disconnected,
		settings: nav.meOpen,
		// The workspace composer may use a Bot even when no chat is foregrounded.
		currentConversation: nav.chatTab ? nav.conversation : undefined,
		readingComposer: !nav.meOpen && dock.chat.allowReadingQuote,
		history: dock.history,
		personId: nav.person?.id,
		defaultBot: nav.bot,
		contacts: nav.contacts,
		recordingCover: dock.recordingSurface.cover,
		onRecordingCollapse: dock.recordingSurface.collapse,
		botStatusMode: nav.desktop ? "manual" : nav.layoutMode === "wide" ? "inline" : "cover",
		onBotDeleted: nav.removedConversation,
		onLeftGroup: (id) => {
			if (nav.conversation?.id === id)
				nav.navigation.back(
					nav.tab === "people" ? (nav.openedDetail === "contacts" ? PEOPLE_CONTACTS_PATH : PEOPLE_PATH) : AI_PATH,
				);
		},
	});

	const { list, content } = nav.base
		? frameScreens(nav.tab, {
				phone: nav.phone,
				layers: nav.layers,
				sideExpanded: nav.layers.expanded,
				opened: nav.openedDetail,
				contactScreens: nav.contactScreens,
				meOpen: nav.meOpen,
				sideCover: nav.sideCover,
				disconnected: nav.disconnected,
				selection: nav.selection,
				conversation: nav.peopleHistory ?? nav.conversation,
				conversationsLoaded: Boolean(nav.items),
				contacts: nav.contacts,
				visits: { route: nav.visitsRoute, folder: nav.visitFolder },
				taskSelection: nav.taskSelection,
				memoryView: nav.memoryView,
				chat: dock.chat,
				navigation: nav.navigation,
				tabs: nav.tabs,
				preset: dock.preset,
				onOpenMember: openMember,
				botSettings,
				onMention: dock.draft.loaded ? (id, name) => mentionInDraft(dock.draft, id, name) : undefined,
				onMemoryDirty: nav.setMemoryDirty,
			})
		: { list: null, content: <NotFoundPage /> };

	const me = nav.meOpen
		? frameMeStack({
				section: nav.section,
				standaloneLabel: nav.directQuota ? t("me.sections.quota") : undefined,
				detail: nav.settingsDetail,
				deviceOrigin: nav.settingsState?.deviceOrigin,
				channelOrigin: nav.settingsState?.channelOriginBotId,
				locationKey: nav.location.key,
				closeLabel: t("app.close"),
				onClose: () => nav.navigation.back(nav.tabLocation),
				defer: deferred,
				onOpen: nav.directQuota
					? (path, state) =>
							nav.navigation.open(path, path.startsWith("/me/quota/") ? { ...state, fromChatQuota: true } : state)
					: nav.navigation.open,
				onBack: nav.navigation.back,
				onBotDirtyChange: nav.setBotDirty,
				onBotDeleted: nav.removedConversation,
				legacy: {
					localFiles: dock.localFiles,
					onModelDirtyChange: (dirty) => {
						nav.modelDirty.current = dirty;
					},
				},
			})
		: undefined;

	// Every signed-in page reports an outage once; the conversation pane also marks its live replies.
	useReconnectNotice(nav.disconnected, dock.chatVisible, nav.person?.id, { page: true });

	const openConversationId =
		dock.historyVisible || (nav.chatTab && !nav.visitFolder && !nav.meOpen && !nav.sideCover && !dock.preset.drawerOpen)
			? nav.conversation?.id
			: undefined;
	const activeItemId = !nav.meOpen && !nav.sideCover ? nav.taskSelection : null;
	const watchedConversationId =
		openConversationId ?? (activeItemId ? dock.chat.itemSession.data?.conversation.id : undefined);

	const pending = pendingRequestCount(useFriendRequests().data?.items, nav.person?.id);
	const unread = useMemo(() => {
		const label = (mark: { count: number }) =>
			mark.count ? t("messages.unread", { count: mark.count }) : t("messages.unreadMuted");
		const ai = openConversationId
			? aiUnread(
					nav.items?.filter(({ id }) => id !== openConversationId),
					nav.groupsContext,
				)
			: nav.unreadMarks.ai;
		const chats =
			PEOPLE_ENABLED && openConversationId
				? peopleUnread(
						nav.items?.filter(
							(item) => item.id !== openConversationId && isVisiblePeopleConversation(item, nav.groupsContext.personId),
						),
						nav.groupsContext,
					)
				: nav.unreadMarks.people;
		const people = pending ? { count: chats.count + pending, dot: false } : chats;
		return {
			...(PEOPLE_ENABLED && (people.count || people.dot) ? { people: { ...people, label: label(people) } } : {}),
			...(ai.count || ai.dot ? { ai: { ...ai, label: label(ai) } } : {}),
		};
	}, [nav.groupsContext, nav.items, nav.unreadMarks, openConversationId, pending, t]);
	const badgeCount = useMemo(() => {
		if (!nav.items) return 0;
		return nav.items.reduce((sum, item) => {
			if (item.muted || item.hiddenFromMessages || item.visit?.role === "host") return sum;
			return sum + (item.unreadCount ?? 0);
		}, 0);
	}, [nav.items]);
	useEffect(() => {
		if (!nav.items) return;
		void setNativeIosBadgeCount(badgeCount);
		return subscribeForeground(() => {
			if (isForeground()) void setNativeIosBadgeCount(badgeCount);
		});
	}, [nav.items, badgeCount]);
	useEffect(() => {
		const sync = () => void setNativeActiveConversation(isForeground() ? (watchedConversationId ?? null) : null);
		sync();
		return subscribeForeground(sync);
	}, [watchedConversationId]);

	const listening = dock.recordingSurface.listeningConversationId;
	const tabConfig = {
		current: nav.tab,
		onSelect: (id: typeof nav.tab) =>
			nav.meOpen && id === nav.tab ? nav.navigation.back(nav.tabLocation) : nav.tabs.go(tabPath(id)),
		labels: frameTabLabels(t),
		ariaLabel: t("nav.tabs"),
		unread,
		mobileBot: {
			label: t("nav.ai"),
			active: nav.mobileBot,
			picker:
				nav.mobileBot && !nav.meOpen
					? (close: () => void) => <BotDockPicker current={nav.activePeer?.memberId ?? nav.bot?.id} close={close} />
					: undefined,
			icon: (
				<BotTabAvatar
					bot={nav.activePeer?.kind === "bot" ? nav.activePeer : nav.bot}
					listening={!!listening && listening === (nav.activePeer ? nav.conversation?.id : nav.primary?.id)}
					working={nav.mobileBot && botWorking}
					unreadCount={unread.ai?.count}
					muted={unread.ai?.dot}
				/>
			),
			onSelect: () => nav.tabs.go(MAIN_BOT_PATH),
		},
	};

	const returnToActivity = useActivityReturn(nav.location, nav.conversation?.id);
	const renderedContent = nav.chatTab ? (
		<FileDropZone
			key={nav.conversation?.id}
			onFiles={dock.draft.addFiles}
			disabled={
				!nav.conversation ||
				nav.conversation.kind === "system" ||
				!dock.draft.loaded ||
				dock.draft.sending ||
				nav.meOpen ||
				nav.composerKind === null
			}
		>
			<BotTabWork value={nav.mobileBot ? setBotWorking : undefined}>
				<ReturnToActivity value={returnToActivity}>{deferred(content)}</ReturnToActivity>
			</BotTabWork>
		</FileDropZone>
	) : (
		content && deferred(content)
	);

	return {
		side,
		me,
		list: list ? deferred(list) : null,
		content: renderedContent,
		hasContent: Boolean(content),
		tabConfig,
		railActions: (
			<>
				<UpdateReadyButton />
				<InviteRailButton section={nav.section} onOpen={nav.navigation.open} />
			</>
		),
		watchedConversationId,
	};
}

export function FrameNotificationBridge({
	nav,
	watchedConversationId,
	children,
}: {
	nav: FrameNavigationState;
	watchedConversationId: string | undefined;
	children: ReactNode;
}) {
	return (
		<BotChoicesProvider groups={nav.groups} mode={nav.layoutMode ?? "mobile"}>
			{children}
			<FrameEffects conversationId={watchedConversationId ?? null} />
			<MessageNotifications
				key={nav.person?.id}
				personId={nav.person?.id}
				conversationId={watchedConversationId ?? null}
				profileFor={(id, chatId) =>
					nav.contacts?.find((member) => member.id === id) ??
					nav.items?.find((entry) => entry.id === chatId)?.members.find((member) => member.memberId === id)
				}
				onOpen={(id, itemId, messageId) => {
					const target = nav.items?.find((entry) => entry.id === id);
					const path =
						!itemId && target
							? conversationPath(target, nav.groupsContext)
							: notificationDestination(id, itemId, nav.primary?.id);
					if (!messageId || !id) return nav.tabs.go(path);
					void nav.navigate(path, {
						replace:
							nav.location.pathname === path || (nav.phone && nav.mobileBot && !itemId && path.startsWith("/ai")),
						state: { notification: { conversationId: id, recipientMemberId: nav.person?.id, messageId } },
					});
				}}
			/>
		</BotChoicesProvider>
	);
}
