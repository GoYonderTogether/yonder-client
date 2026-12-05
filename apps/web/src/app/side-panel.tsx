import { conversationPeer } from "@yonder/chat-model";
import { GroupInfo } from "@yonder/feature-members";
import type { Conversation, ConversationMember, Member } from "@yonder/protocol";
import { ListGroup, ListRow } from "@yonder/ui-components";
import {
	DiscardChangesDialog,
	type LayoutMode,
	ShellProvider,
	type SidePage,
	SidePanelProvider,
	type SideStack,
	useOptionalSidePanel,
} from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Activity, Bot, Ellipsis, Mic, UserRound, Users } from "lucide-react";
import { type ReactNode, useLayoutEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { BotStatusPanel } from "../pages/bot-status/bot-status-panel.tsx";
import { conversationTitle } from "../pages/conversation-presentation.tsx";
import { MemberCardView } from "../pages/member-card.tsx";
import {
	BotConversationActions,
	CHAT_BOT_PAGE_TITLE,
	type ChatBotPage,
	ChatBotSettings,
	ChatBotSettingsChild,
} from "./chat-bot-settings.tsx";
import { ConversationNotificationSettings } from "./conversation-notification-settings.tsx";
import { MeetingPanelSlot, RECORDING_PAGE_KEY } from "./meeting-recording-host.tsx";
import { type DetailTabs, entryKey, type SideEntry } from "./use-detail-tabs.ts";

function memberDetail(
	member: ConversationMember | Member,
	personId: string | undefined,
	defaultBot: Member | undefined,
	contacts: readonly Member[] | undefined,
	conversationId?: string,
): SideEntry | null {
	const id = "memberId" in member ? member.memberId : member.id;
	const contact = contacts?.find((item) => item.id === id);
	if (id === defaultBot?.id || (contact?.kind === "bot" && contact.ownerId === personId))
		return { kind: "bot", id, conversationId };
	const handle = member.handle ?? contact?.handle;
	return handle ? { kind: "member", handle, title: member.displayName, conversationId } : null;
}

/** Resolves the active sidebar stack's saved descriptors against the account's current resources. */
export function useSideStack({
	layers,
	settings,
	currentConversation,
	conversations,
	personId,
	defaultBot,
	contacts,
	recordingCover,
	onRecordingCollapse,
	botStatusCover,
	onBotDeleted,
	onLeftGroup,
}: {
	layers: DetailTabs;
	settings: boolean;
	currentConversation: Conversation | undefined;
	conversations: readonly Conversation[] | undefined;
	personId: string | undefined;
	defaultBot: Member | undefined;
	contacts: readonly Member[] | undefined;
	/** Whether an open recording panel covers the chat (below 960 px) or shares the window. */
	recordingCover: boolean;
	onRecordingCollapse: () => Promise<boolean>;
	botStatusCover: boolean;
	onBotDeleted: (chatId: string | undefined) => boolean;
	onLeftGroup: (conversationId: string) => void;
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const tabs = layers.tabs.flatMap((tab) => {
		const pages = tab.entries.flatMap(({ key, value }): SidePage[] => {
			const resolved = render(tab.key, key, value);
			return resolved
				? [
						{
							...resolved,
							content: (
								<ScopedPage key={layers.scopeKey} layers={layers} tab={tab.key} page={key}>
									{resolved.content}
								</ScopedPage>
							),
						},
					]
				: [];
		});
		return pages[0] ? [{ key: tab.key, pages }] : [];
	});
	const active = tabs.find((tab) => tab.key === layers.active);
	const settingsTab = layers.tabs.find((tab) => tab.key === layers.active)?.settings;
	const recordingActive = active?.key === RECORDING_PAGE_KEY;
	const afterRecording = (next: () => void) => {
		void onRecordingCollapse().then((closed) => {
			if (closed) next();
		});
	};
	const side: SideStack = {
		tabs,
		active: active?.key ?? null,
		expanded: Boolean(active && layers.expanded && (!settings || settingsTab)),
		onActivate: layers.activate,
		onMove: layers.move,
		onBack: () => (recordingActive ? afterRecording(() => layers.back(RECORDING_PAGE_KEY)) : layers.back()),
		onClose: (key) => (key === RECORDING_PAGE_KEY ? afterRecording(() => layers.close(key)) : layers.close(key)),
		onCloseAll: () => {
			if (layers.singleChatDetail) layers.close();
			else layers.closeAll(tabs.some((tab) => tab.key === RECORDING_PAGE_KEY) ? onRecordingCollapse : undefined);
		},
		onCollapse: () => (recordingActive ? afterRecording(layers.collapse) : layers.collapse()),
		labels: {
			pane: t("nav.detailPane"),
			back: t("app.back"),
			close: t("app.close"),
			closeTab: (title) => t("nav.closeDetailTab", { title }),
			closeAll: t("nav.closeAllDetails"),
			closeAllCount: (count) => t("nav.closeAllDetailsCount", { count }),
			collapse: t("nav.collapseDetails"),
			expand: t("nav.expandDetails"),
			resize: t("nav.resizeDetails"),
		},
	};
	const peer = currentConversation?.kind === "direct" ? conversationPeer(currentConversation, personId) : undefined;
	const botDetail =
		peer?.kind === "bot" && currentConversation
			? { kind: "bot-status" as const, id: peer.memberId, conversationId: currentConversation.id }
			: null;
	const identity = peer?.kind === "bot" ? chatMemberDetail(peer.memberId) : null;
	const activeBotStatus = botDetail !== null && side.active === entryKey(botDetail);
	const foreground = useRef<{ conversationId: string | undefined; statusOpen: boolean }>(undefined);
	const conversationId = currentConversation?.id;
	const statusOpen = side.expanded && side.active?.startsWith("bot-status:") === true;
	useLayoutEffect(() => {
		const previous = foreground.current;
		foreground.current = { conversationId, statusOpen };
		if (!previous?.statusOpen || previous.conversationId === conversationId || !botDetail || statusOpen) return;
		layers.open(botDetail);
	}, [botDetail, conversationId, layers, statusOpen]);
	return {
		side,
		openMember: (memberId: string) => {
			const detail = chatMemberDetail(memberId);
			if (detail) layers.open(detail);
		},
		openConversationActions:
			currentConversation && currentConversation.kind !== "system"
				? () => {
						const actions = { kind: "conversation-actions" as const, conversationId: currentConversation.id };
						if (side.active === entryKey(actions) && side.expanded) layers.close();
						else layers.open(actions);
					}
				: undefined,
		botSettings:
			botDetail && identity
				? {
						active: activeBotStatus,
						expanded: activeBotStatus && side.expanded,
						collapsedTabCount: activeBotStatus && !side.expanded && side.tabs.length > 1 ? side.tabs.length : undefined,
						toggle: () => (activeBotStatus && side.expanded ? layers.collapse() : layers.open(botDetail)),
					}
				: undefined,
	};

	function chatMemberDetail(memberId: string): SideEntry | null {
		const member =
			(memberId === defaultBot?.id ? defaultBot : contacts?.find((item) => item.id === memberId)) ??
			currentConversation?.members.find((item) => item.memberId === memberId);
		if (!member) return null;
		if (currentConversation?.kind === "group") {
			return member.handle
				? {
						kind: "member",
						handle: member.handle,
						title: member.displayName,
						conversationId: currentConversation.id,
					}
				: null;
		}
		return memberDetail(member, personId, defaultBot, contacts, currentConversation?.id);
	}

	function render(tab: string, key: string, entry: SideEntry): SidePage | null {
		const conversation =
			"conversationId" in entry ? conversations?.find((item) => item.id === entry.conversationId) : undefined;
		const peer = conversation?.kind === "direct" ? conversationPeer(conversation, personId) : undefined;
		const preferences =
			conversation && !conversation.closedReason ? (
				<ConversationNotificationSettings id={conversation.id} muted={conversation.muted === true} />
			) : undefined;
		switch (entry.kind) {
			case "conversation-actions": {
				if (!conversation || conversation.kind === "system") return null;
				const identity = peer?.kind === "bot" ? memberDetail(peer, personId, defaultBot, contacts) : null;
				const ownerActions = identity?.kind === "bot" && !conversation.visit && !conversation.closedReason;
				return {
					key,
					title: t("chat.settings"),
					desktopHeader: "close-only",
					icon: <Ellipsis size={ICON_SIZE.sm} aria-hidden="true" />,
					content: (
						<div className="flex flex-col gap-[var(--spacing-4)] p-[var(--spacing-4)]">
							{peer?.kind === "bot" && identity ? (
								<ListGroup>
									<ListRow
										title={t("botStatus.title")}
										chevron
										onClick={() =>
											layers.open({
												kind: "bot-status",
												id: peer.memberId,
												conversationId: conversation.id,
											})
										}
									/>
								</ListGroup>
							) : null}
							{preferences}
							{ownerActions ? <BotConversationActions conversationId={conversation.id} /> : null}
						</div>
					),
				};
			}
			case "bot-status": {
				const member = conversation?.members.find((candidate) => candidate.memberId === entry.id);
				if (member?.kind !== "bot") return null;
				const identity = memberDetail(member, personId, defaultBot, contacts, conversation?.id);
				if (!identity) return null;
				return {
					key,
					title: t("botStatus.title"),
					desktopHeader: "close-only",
					cover: botStatusCover,
					icon: <Activity size={ICON_SIZE.sm} aria-hidden="true" />,
					content: (
						<BotStatusPanel
							bot={member}
							owner={identity.kind === "bot"}
							primary={member.memberId === defaultBot?.id}
							conversation={conversation}
							contacts={contacts ?? []}
							onOpenIdentity={() => layers.push(identity, tab)}
						/>
					),
				};
			}
			case "bot":
			case "bot-page": {
				const bot = defaultBot?.id === entry.id ? defaultBot : contacts?.find((item) => item.id === entry.id);
				if (!bot || !personId || bot.kind !== "bot" || (bot !== defaultBot && bot.ownerId !== personId)) return null;
				const openBotPage = (page: ChatBotPage) => layers.push({ kind: "bot-page", id: bot.id, page }, tab);
				return entry.kind === "bot"
					? {
							key,
							title: bot.displayName,
							icon: <Bot size={ICON_SIZE.sm} aria-hidden="true" />,
							content: (
								<ChatBotSettings
									bot={bot}
									onOpenPage={openBotPage}
									onDeleted={(chatId) => {
										const leftContacts = onBotDeleted(chatId);
										// Leaving Contacts also closes the phone detail route.
										layers.remove([tab], !leftContacts);
									}}
								/>
							),
						}
					: {
							key,
							title: t(CHAT_BOT_PAGE_TITLE[entry.page]),
							icon: <Bot size={ICON_SIZE.sm} aria-hidden="true" />,
							content: (
								<ChatBotDetailPage
									bot={bot}
									page={entry.page}
									layers={layers}
									tab={tab}
									pageKey={key}
									onOpenPage={openBotPage}
								/>
							),
						};
			}
			case "member":
				return {
					key,
					title: entry.title ?? t("members.card.title"),
					icon: <UserRound size={ICON_SIZE.sm} aria-hidden="true" />,
					content: (
						<MemberCardView
							handle={entry.handle}
							onOpenConversation={(id) => navigate(`/messages/${encodeURIComponent(id)}`)}
							onOpenOwner={(handle) => layers.push({ kind: "member", handle }, tab)}
							onOpenBot={(handle) => layers.push({ kind: "member", handle }, tab)}
							onOpenPrivacy={() => navigate("/me/privacy")}
							onHome={() => layers.close(tab)}
						/>
					),
				};
			case "group":
				if (conversation?.kind !== "group") return null;
				return {
					key,
					title: conversationTitle(conversation, personId) || t("members.group.title"),
					desktopHeader: "close-only",
					icon: <Users size={ICON_SIZE.sm} aria-hidden="true" />,
					content: (
						<GroupInfo
							conversation={conversation}
							personId={personId}
							onOpenMember={(member) => {
								const detail = memberDetail(member, personId, defaultBot, contacts, conversation.id);
								if (detail?.kind === "bot")
									layers.push({ kind: "bot-status", id: detail.id, conversationId: conversation.id }, tab);
								else if (detail) layers.push(detail, tab);
							}}
							onLeft={() => {
								layers.remove([tab]);
								onLeftGroup(conversation.id);
							}}
						/>
					),
				};
			case "recording":
				return {
					key,
					title: t("meetingRecorder.panelTitle"),
					icon: <Mic size={ICON_SIZE.sm} aria-hidden="true" />,
					cover: recordingCover,
					preserveOnResize: true,
					preferredWidth: 400,
					content: <MeetingPanelSlot />,
				};
			case "page":
				return entry.page;
		}
	}
}

export function DetailDiscardDialog({
	layers,
	mode,
	desktop,
}: {
	layers: DetailTabs;
	mode: LayoutMode;
	desktop: boolean;
}) {
	const { t } = useTranslation();
	return (
		<ShellProvider value={{ mode, desktop, left: null, meOpen: false }}>
			<DiscardChangesDialog
				open={Boolean(layers.confirm)}
				body={t("bots.discardChanges")}
				onCancel={layers.clearConfirmation}
				onConfirm={() => {
					layers.confirm?.();
					layers.clearConfirmation();
				}}
			/>
		</ShellProvider>
	);
}

function ScopedPage({
	layers: { controlsFor },
	tab,
	page,
	children,
}: {
	layers: DetailTabs;
	tab: string;
	page: string;
	children: ReactNode;
}) {
	const primaryResource = useOptionalSidePanel()?.primaryResource ?? null;
	const controls = useMemo(
		() => ({ ...controlsFor(tab, page), primaryResource }),
		[controlsFor, tab, page, primaryResource],
	);
	return <SidePanelProvider value={controls}>{children}</SidePanelProvider>;
}

function ChatBotDetailPage({
	bot,
	page,
	layers: { controlsFor },
	tab,
	pageKey,
	onOpenPage,
}: {
	bot: Member;
	page: ChatBotPage;
	layers: DetailTabs;
	tab: string;
	pageKey: string;
	onOpenPage: (page: ChatBotPage) => void;
}) {
	const controls = useMemo(() => controlsFor(tab, pageKey), [controlsFor, tab, pageKey]);
	return (
		<ChatBotSettingsChild
			bot={bot}
			page={page}
			back={() => controls.back(pageKey)}
			onDirtyChange={controls.setDirty}
			onOpenPage={onOpenPage}
		/>
	);
}
