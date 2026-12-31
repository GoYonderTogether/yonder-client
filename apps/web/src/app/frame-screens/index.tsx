import type { TabId } from "@yonder/ui-shell";
import { AiContent } from "./ai.tsx";
import type { FrameScreenContext, FrameScreens } from "./context.ts";
import { peopleScreens } from "./people.tsx";
import { memoryScreens, tasksScreens } from "./work.tsx";

/** The list and content each tab hands the shell. */
export function frameScreens(tab: TabId, ctx: FrameScreenContext & { phone: boolean }): FrameScreens {
	switch (tab) {
		case "ai":
			return {
				list: null,
				content: <AiContent {...ctx} />,
			};
		case "people":
			return peopleScreens(ctx);
		case "memory":
			return memoryScreens(ctx);
		case "tasks":
			return tasksScreens(ctx);
	}
}

export type { FrameScreenContext } from "./context.ts";
