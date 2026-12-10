import type { TabId } from "@yonder/ui-shell";
import { AiContent, AiWorkspaceStart } from "./ai.tsx";
import type { FrameScreenContext, FrameScreens } from "./context.ts";
import { ideasScreens, memoryScreens, tasksScreens } from "./work.tsx";

/** The list and content each tab hands the shell. */
export function frameScreens(tab: TabId, ctx: FrameScreenContext & { phone: boolean }): FrameScreens {
	switch (tab) {
		case "ai":
			return {
				list: null,
				workspaceStart: ctx.desktop && !ctx.visits.route && ctx.conversation ? <AiWorkspaceStart {...ctx} /> : null,
				content: <AiContent {...ctx} />,
			};
		case "memory":
			return memoryScreens(ctx);
		case "ideas":
			return ideasScreens(ctx);
		case "tasks":
			return tasksScreens(ctx);
	}
}

export type { FrameScreenContext } from "./context.ts";
