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
	meOpen: boolean;
	sideCover: boolean;
	disconnected: boolean;
	selection: string | null;
	conversation: Conversation | undefined;
	conversationsLoaded: boolean;
	contacts: readonly Member[] | undefined;
	visits: { route: boolean; folder: boolean };
	taskSelection: string | null;
	memoryView: MemoryView;
	chat: ReturnType<typeof useFrameChat>;
	navigation: ReturnType<typeof usePageNavigation>;
	tabs: ReturnType<typeof usePhoneTabs>;
	preset: ReturnType<typeof useTaskPreset>;
	onOpenMember: (memberId: string) => void;
	botSettings: ConversationBotSettings | undefined;
	onMention: ((memberId: string, displayName: string) => void) | undefined;
	onMemoryDirty: (dirty: boolean) => void;
}

export interface PeopleScreenContext extends FrameScreenContext {
	desktop: boolean;
	sideExpanded: boolean;
	opened: string | null;
	chatOpen: number;
	onOpenChat: (drop?: { conversationId: string; files: File[] }) => void;
	layers: ReturnType<typeof useDetailTabs>;
	contactScreens?: ReturnType<typeof useContactScreens>;
	contactConversation?: Conversation | undefined;
	onOpenMeetings?: (() => void) | undefined;
	onOpenHandle: (handle: string, title?: string) => void;
}

export interface FrameScreens {
	list: ReactNode | null;
	content: ReactNode;
}
