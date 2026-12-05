import type { TabId } from "@yonder/ui-shell";
import { AiContent } from "./ai.tsx";
import type { FrameScreenContext, FrameScreens } from "./context.ts";
import { peopleScreens } from "./people.tsx";
import { ideasScreens, memoryScreens, tasksScreens } from "./work.tsx";

/** The list and content each tab hands the shell. */
export function frameScreens(tab: TabId, ctx: FrameScreenContext & { phone: boolean }): FrameScreens {
	switch (tab) {
		case "ai":
			return { list: null, content: <AiContent {...ctx} /> };
		case "memory":
			return memoryScreens(ctx);
		case "ideas":
			return ideasScreens(ctx);
		case "tasks":
			return tasksScreens(ctx);
		case "people":
			return peopleScreens(ctx);
	}
}

export type { FrameScreenContext } from "./context.ts";
