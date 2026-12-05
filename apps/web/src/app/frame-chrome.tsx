import { ClosedGroupNotice } from "@yonder/feature-members";
import type { Conversation, Member } from "@yonder/protocol";
import { type AppShellProps, type TabId, tabPath } from "@yonder/ui-shell";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import type { MessageListUnread } from "../pages/conversation-presentation.tsx";
import { BotTabAvatar } from "../pages/unread-badge.tsx";
import type { usePageNavigation } from "./use-page-navigation.ts";
import { MAIN_BOT_PATH, type usePhoneTabs } from "./use-phone-tabs.ts";

export function frameTabLabels(t: TFunction, webYonder = false): Record<TabId, string> {
	return {
		messages: webYonder ? "Yonder" : t("nav.messages"),
		tasks: t("nav.tasks"),
		memory: t("nav.memory"),
		contacts: t("chatActions.contacts"),
	};
}

export function chatDockFor(composer: ReactNode, task: boolean, visible: boolean, conversation?: Conversation) {
	if (task) return composer;
	if (!visible || conversation?.kind === "system") return null;
	return conversation?.closedReason ? <ClosedGroupNotice conversation={conversation} /> : composer;
}

export function frameTabChrome(
	t: TFunction,
	current: TabId,
	web: boolean,
	state: { meOpen: boolean; tabLocation: string; mobileBot: boolean },
	{
		bot,
		primary,
		messagesUnread,
	}: { bot: Member | undefined; primary: Conversation | undefined; messagesUnread: MessageListUnread },
	navigation: ReturnType<typeof usePageNavigation>,
	tabs: ReturnType<typeof usePhoneTabs>,
): AppShellProps["tab"] {
	return {
		current,
		onSelect: (id) => {
			if (state.meOpen && id === current) return navigation.back(state.tabLocation);
			const path = navigation.current();
			if (web && id === "messages" && (path === MAIN_BOT_PATH || path === "/messages")) return;
			tabs.go(web && id === "messages" ? MAIN_BOT_PATH : tabPath(id));
		},
		labels: frameTabLabels(t, web),
		railBotIcon: web ? <BotTabAvatar bot={bot} unreadCount={undefined} /> : undefined,
		ariaLabel: t("nav.tabs"),
		messagesUnread: {
			...messagesUnread,
			label: messagesUnread.count ? t("messages.unread", { count: messagesUnread.count }) : t("messages.unreadMuted"),
		},
		mobileBot: {
			label: bot?.selectedNickname || bot?.displayName || t("nav.mainBot"),
			active: state.mobileBot,
			icon: <BotTabAvatar bot={bot} unreadCount={primary?.unreadCount} muted={primary?.muted} />,
			onSelect: () => tabs.go(MAIN_BOT_PATH),
		},
	};
}
