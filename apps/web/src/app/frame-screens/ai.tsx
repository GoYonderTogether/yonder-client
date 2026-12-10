import { BOT_VISITS_PATH } from "@yonder/ui-shell";
import { BotSwitcher } from "../../pages/ai/bot-switcher.tsx";
import { VisitsList } from "../../pages/ai/visits-list.tsx";
import { ConversationPage } from "../../pages/messages-page.tsx";
import { NotFoundPage } from "../../pages/not-found-page.tsx";
import type { FrameScreenContext } from "./context.ts";

export function AiWorkspaceStart(ctx: FrameScreenContext) {
	return (
		<BotSwitcher
			current={ctx.conversation}
			readActive={!ctx.meOpen && !ctx.sideCover && !ctx.preset.drawerOpen}
			visitsOpen={false}
			onOpen={ctx.tabs.go}
			inline
		/>
	);
}

/** 「AI」: the main Bot's conversation, another own Bot's, or the folder of strangers visiting. */
export function AiContent(ctx: FrameScreenContext) {
	const { conversation, visits, selection } = ctx;
	const readActive = !ctx.meOpen && !ctx.sideCover && !ctx.preset.drawerOpen;
	if (visits.folder)
		return <VisitsList current={null} onOpen={(id) => ctx.tabs.go(`${BOT_VISITS_PATH}/${encodeURIComponent(id)}`)} />;
	const missing = ctx.conversationsLoaded && !conversation && (visits.route || Boolean(selection));
	if (missing) return <NotFoundPage />;
	return (
		<ConversationPage
			key={`${conversation?.id ?? ""}:${ctx.chatOpen}`}
			conversationId={conversation?.id ?? null}
			disconnected={ctx.disconnected}
			mainBotHome={!visits.route}
			contacts={ctx.contacts}
			readActive={readActive}
			onOpenMeeting={(id) => ctx.navigation.open(`/tasks/${encodeURIComponent(id)}`)}
			onOpenMember={ctx.onOpenMember}
			botSettings={ctx.botSettings}
			onMention={ctx.onMention}
			leading={
				ctx.desktop ? (
					<BotSwitcher current={conversation} readActive={readActive} visitsOpen={visits.route} onOpen={ctx.tabs.go} />
				) : undefined
			}
		/>
	);
}
