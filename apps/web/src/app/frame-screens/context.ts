import type { Conversation, Member } from "@yonder/protocol";
import type { ReactNode } from "react";
import type { ConversationBotSettings } from "../../pages/conversation-agent-header.tsx";
import type { MemoryView } from "../../pages/memory/memory-view.ts";
import type { useContactScreens } from "../contact-screens.tsx";
import type { useDetailTabs } from "../use-detail-tabs.ts";
import type { useFrameChat } from "../use-frame-chat.ts";
import type { usePageNavigation } from "../use-page-navigation.ts";
import type { usePhoneTabs } from "../use-phone-tabs.ts";
import type { useTaskPreset } from "../use-task-preset.ts";

/** What each tab's screens read from the frame. The frame decides; the screens only assemble. */
export interface FrameScreenContext {
	desktop: boolean;
	meOpen: boolean;
	sideCover: boolean;
	sideExpanded: boolean;
	disconnected: boolean;
	/** The first and second path segments below the tab. */
	opened: string | null;
	selection: string | null;
	/** The conversation this page is about: a Bot or person chat on the AI and people tabs. */
	conversation: Conversation | undefined;
	conversationsLoaded: boolean;
	contacts: Member[] | undefined;
	visits: { route: boolean; folder: boolean; watching: boolean };
	/** Bumped when a list row is opened, so reopening the same chat resets its scroll. */
	chatOpen: number;
	taskSelection: string | null;
	memoryView: MemoryView;
	chat: ReturnType<typeof useFrameChat>;
	navigation: ReturnType<typeof usePageNavigation>;
	tabs: ReturnType<typeof usePhoneTabs>;
	preset: ReturnType<typeof useTaskPreset>;
	layers: ReturnType<typeof useDetailTabs>;
	contactScreens?: ReturnType<typeof useContactScreens>;
	contactConversation?: Conversation | undefined;
	onOpenChat: () => void;
	onOpenMeetings?: (() => void) | undefined;
	onOpenMember: (memberId: string) => void;
	onOpenHandle: (handle: string, title?: string) => void;
	botSettings: ConversationBotSettings | undefined;
	onMention: ((memberId: string, displayName: string) => void) | undefined;
	onMemoryDirty: (dirty: boolean) => void;
}

export interface FrameScreens {
	workspaceStart?: ReactNode;
	list: ReactNode | null;
	content: ReactNode;
}
