import { conversationPeer } from "@yonder/chat-model";
import type { Conversation, ConversationMember, Member } from "@yonder/protocol";
import { TaskIcon } from "@yonder/ui-components";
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
import { Activity, Bot, Mic, Sparkles, UserRound, Users } from "lucide-react";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { MeetingPanelSlot, RECORDING_PAGE_KEY } from "../features/meetings/meeting-recording-host.tsx";
import { GroupInfo } from "../features/members/index.ts";
import { BotStatusPanel } from "../pages/bot-status/bot-status-panel.tsx";
import { conversationTitle } from "../pages/conversation-presentation.tsx";
import { MemberCardView } from "../pages/member-card.tsx";
import { TaskDetail } from "../pages/task-detail.tsx";
import { CHAT_BOT_PAGE_TITLE, type ChatBotPage, ChatBotSettings, ChatBotSettingsChild } from "./chat-bot-settings.tsx";
import { ConversationNotificationSettings } from "./conversation-notification-settings.tsx";
import { focusOrigin } from "./focus-return.ts";
import { type DetailTabs, entryKey, type SideEntry } from "./use-detail-tabs.ts";
import { WatchDetail } from "./watch-detail.tsx";
import type { ChatPopoverContent } from "./web-chat-popover.tsx";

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
	disconnected = false,
	settings,
	readingComposer,
	currentConversation,
	history,
	personId,
	defaultBot,
	contacts,
	recordingCover,
	onRecordingCollapse,
	botStatusMode,
	onBotDeleted,
	onLeftGroup,
}: {
	layers: DetailTabs;
	disconnected?: boolean;
	settings: boolean;
	readingComposer: boolean;
	currentConversation: Conversation | undefined;
	history: ReactNode;
	personId: string | undefined;
	defaultBot: Member | undefined;
	contacts: readonly Member[] | undefined;
	/** Whether an open recording panel covers the chat (below 960 px) or shares the window. */
	recordingCover: boolean;
	onRecordingCollapse: () => Promise<boolean>;
	botStatusMode: "manual" | "inline" | "cover";
	onBotDeleted: (chatId: string | undefined) => void;
	onLeftGroup: (conversationId: string) => void;
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const location = useLocation();
	// Key by the actual opening, not a resource ID shared between tabs or accounts.
	const [titles, setTitles] = useState(() => new Map<SidePage, string>());
	const setTitle = useCallback((page: SidePage, title?: string) => {
		setTitles((old) => {
			if (old.get(page) === title) return old;
			const next = new Map(old);
			if (title) next.set(page, title);
			else next.delete(page);
			return next;
		});
	}, []);
	const selected = layers.tabs.find((tab) => tab.key === layers.active);
	const expanded = Boolean(layers.expanded && (!settings || selected?.settings));
	const tabs = layers.tabs.flatMap((tab) => {
		const pages: SidePage[] = [];
		for (const { key, value } of tab.entries) {
			// A cached chat descriptor is only eligible in its owning foreground conversation.
			// Stop at a missing parent rather than promoting one of its children to a new root.
			if ("conversationId" in value && value.conversationId && value.conversationId !== currentConversation?.id) break;
			const visible = expanded && selected === tab && tab.entries.at(-1)?.key === key;
			const resolved = render(tab.key, key, value, visible);
			if (!resolved) break;
			pages.push({
				...resolved,
				content: (
					<ScopedPage key={layers.scopeKey} layers={layers} tab={tab.key} page={key}>
						{resolved.content}
					</ScopedPage>
				),
			});
		}
		return pages[0] ? [{ key: tab.key, pages, hasParent: Boolean(tab.onReturn) }] : [];
	});
	const active = tabs.find((tab) => tab.key === layers.active);
	const recordingActive = active?.key === RECORDING_PAGE_KEY;
	const afterRecording = (next: () => void) => {
		void onRecordingCollapse().then((closed) => {
			if (closed) next();
		});
	};
	const side: SideStack = {
		tabs,
		active: active?.key ?? null,
		expanded: Boolean(active && expanded),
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
	const owned =
		identity?.kind === "bot"
			? defaultBot?.id === identity.id
				? defaultBot
				: contacts?.find((contact) => contact.id === identity.id)
			: undefined;
	const configurable =
		owned &&
		personId &&
		currentConversation?.kind === "direct" &&
		!currentConversation.visit &&
		!currentConversation.closedReason;
	const legacyStatusRoot = botDetail && side.active === entryKey(botDetail) && active?.pages.length === 1;
	let dock: SideStack = {
		...side,
		...(legacyStatusRoot ? { active: null, expanded: false } : {}),
	};
	// Item selection belongs to the chat URL. Never persist a second copy in the user's detail tabs.
	const params = new URLSearchParams(location.search);
	if (!settings && configurable && identity && peer && params.get("activity") === "items") {
		const id = params.get("focus");
		const show = (view: "list" | "chat" | "close") => {
			const next = new URLSearchParams(location.search);
			if (view !== "chat") {
				next.delete("focus");
				next.delete("overview");
			}
			if (view !== "list") next.delete("activity");
			void navigate({ search: next.toString(), hash: location.hash }, { replace: true, state: location.state });
		};
		const close = () => show("close");
		const collapse = () => show(id ? "chat" : "close");
		const page: SidePage = {
			key: id ? `focus:${id}` : "items",
			title: t("tasks.itemHeading"),
			desktopHeader: id ? "actions" : "close-only",
			preferredWidth: 396,
			workspaceMin: 432,
			content: id ? (
				<TaskDetail
					key={id}
					id={id}
					overview={params.get("overview") === id}
					disconnected={disconnected}
					botId={peer.memberId}
					onShowMessages={collapse}
				/>
			) : (
				<BotStatusPanel
					itemsOnly
					bot={peer}
					owner
					defaultBot={defaultBot}
					conversation={currentConversation}
					contacts={contacts ?? []}
					onOpenIdentity={() => layers.open(identity)}
				/>
			),
		};
		dock = {
			...side,
			active: page.key,
			expanded: true,
			tabs: [{ key: page.key, pages: [page], hasParent: Boolean(id) }],
			onBack: () => (focusOrigin(location) ? void navigate(-1) : show(id ? "list" : "close")),
			onClose: close,
			onCloseAll: close,
			onCollapse: collapse,
		};
	}
	return {
		side: dock,
		openMember: (memberId: string) => {
			const detail = chatMemberDetail(memberId);
			if (detail?.kind === "bot" && currentConversation?.kind === "group")
				layers.open({ kind: "bot-status", id: memberId, conversationId: currentConversation.id });
			else if (detail) layers.open(detail);
		},
		botSettings:
			!settings && identity && peer?.kind === "bot"
				? (((closeStatus, statusText, childPage, initialPreferences) => {
						const open = (page: ChatBotPage, preferences: boolean) => {
							if (!owned) return;
							layers.open({ kind: "bot-page", id: owned.id, page }, childPage(preferences));
						};
						return (
							<BotStatusPanel
								bot={peer}
								owner={identity.kind === "bot"}
								defaultBot={defaultBot}
								compact
								conversation={currentConversation}
								contacts={contacts ?? []}
								statusText={statusText}
								onDismiss={closeStatus}
								onOpenActivity={(page) => layers.open({ kind: "page", page }, childPage(false))}
								initialPreferences={initialPreferences}
								settings={
									configurable && (
										<ChatBotSettings
											inline
											bot={owned}
											conversationId={currentConversation.id}
											onOpenPage={(page) => open(page, true)}
											onDeleted={(chatId) => {
												closeStatus();
												onBotDeleted(chatId);
											}}
										/>
									)
								}
								onOpenIdentity={(preferences) => {
									if (configurable) open("profile", preferences);
									else {
										closeStatus();
										layers.open(identity);
									}
								}}
							/>
						);
					}) satisfies ChatPopoverContent)
				: undefined,
	};

	function chatMemberDetail(memberId: string) {
		const member =
			(memberId === defaultBot?.id ? defaultBot : contacts?.find((item) => item.id === memberId)) ??
			currentConversation?.members.find((item) => item.memberId === memberId);
		return member ? memberDetail(member, personId, defaultBot, contacts, currentConversation?.id) : null;
	}

	function render(tab: string, key: string, entry: SideEntry, visible: boolean): SidePage | null {
		const conversation = "conversationId" in entry && entry.conversationId ? currentConversation : undefined;
		const peer = conversation?.kind === "direct" ? conversationPeer(conversation, personId) : undefined;
		const preferences =
			conversation && !conversation.closedReason ? (
				<ConversationNotificationSettings conversation={conversation} />
			) : undefined;
		switch (entry.kind) {
			case "ai":
				if (!history) return null;
				return {
					key,
					useComposer: true,
					title: t("nav.ai"),
					desktopHeader: "close-only",
					icon: <Sparkles size={ICON_SIZE.sm} aria-hidden="true" />,
					preferredWidth: 400,
					content: history,
				};
			case "bot-status": {
				const member = conversation?.members.find((candidate) => candidate.memberId === entry.id);
				if (member?.kind !== "bot") return null;
				const identity = memberDetail(member, personId, defaultBot, contacts, conversation?.id);
				if (!identity) return null;
				return {
					key,
					title: t("botStatus.title"),
					desktopHeader: "close-only",
					cover: botStatusMode === "cover",
					icon: <Activity size={ICON_SIZE.sm} aria-hidden="true" />,
					content: (
						<BotStatusPanel
							bot={member}
							owner={identity.kind === "bot"}
							defaultBot={defaultBot}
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
							desktopHeader: "back-close",
							icon: <Bot size={ICON_SIZE.sm} aria-hidden="true" />,
							content: (
								<ChatBotSettings
									bot={bot}
									conversationId={
										peer?.memberId === bot.id && !conversation?.visit && !conversation?.closedReason
											? conversation?.id
											: undefined
									}
									onOpenPage={openBotPage}
									onDeleted={(chatId) => {
										onBotDeleted(chatId);
										layers.remove([tab]);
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
						<>
							<MemberCardView
								handle={entry.handle}
								onOpenConversation={(id) => navigate(`/messages/${encodeURIComponent(id)}`)}
								onOpenOwner={(handle) => layers.push({ kind: "member", handle }, tab)}
								onOpenBot={(handle) => layers.push({ kind: "member", handle }, tab)}
								onOpenPrivacy={() => navigate("/me/privacy")}
								onHome={() => layers.close(tab)}
							/>
							{peer?.handle === entry.handle && preferences ? (
								<div className="p-[var(--spacing-4)]">{preferences}</div>
							) : null}
						</>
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
							preferences={preferences}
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
					preferredWidth: 400,
					content: <MeetingPanelSlot />,
				};
			case "page": {
				if (/^(status-)?(goal|schedule):/u.test(key)) {
					const page = entry.page;
					const title = titles.get(page);
					return {
						...page,
						...(!key.startsWith("status-schedule:") ? { fillWorkspace: true, useComposer: readingComposer } : {}),
						title: title ?? t(key.includes("goal:") ? "tasks.goalsTracking" : "tasks.scheduleDetails"),
						icon: title ? <TaskIcon title={title} variant="soft" /> : null,
						content: <WatchDetail value={{ page, visible, setTitle }}>{page.content}</WatchDetail>,
					};
				}
				// Recording people and entries must recheck access on Back, even when the stack keeps the page.
				const evidence = /^meeting:(?:[^:]+:person:|entry:)/u.test(key);
				const timeline = key.startsWith("timeline:");
				return /^(meeting|timeline):/u.test(key)
					? {
							...entry.page,
							title: timeline ? (titles.get(entry.page) ?? entry.page.title) : entry.page.title,
							fillWorkspace: true,
							useComposer: readingComposer,
							ownHeading: evidence || /^meeting:[^:]+$/u.test(key),
							content: timeline ? (
								<WatchDetail value={{ page: entry.page, visible, setTitle }}>{entry.page.content}</WatchDetail>
							) : evidence && !visible ? null : (
								entry.page.content
							),
						}
					: entry.page;
			}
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
