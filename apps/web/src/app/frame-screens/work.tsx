import { IdeasPage, MemoryList, MemoryPage, TaskPage, TasksList } from "../lazy-tabs.ts";
import type { FrameScreenContext, FrameScreens } from "./context.ts";

/** 「记忆」: the memory home and its files; the list and the page are one tree. */
export function memoryScreens(ctx: FrameScreenContext): FrameScreens {
	return {
		list: <MemoryList view={ctx.memoryView} />,
		content: <MemoryPage view={ctx.memoryView} onFileDirtyChange={ctx.onMemoryDirty} />,
	};
}

/** 「灵感」: a page of cards, so the computer shows it as the page and the phone as the tab's list. */
export function ideasScreens(ctx: FrameScreenContext & { phone: boolean }): FrameScreens {
	return ctx.phone ? { list: <IdeasPage />, content: null } : { list: null, content: <IdeasPage /> };
}

/** 「任务」: items and goals; on a phone it is a page pushed from the sidebar. */
export function tasksScreens(ctx: FrameScreenContext & { phone: boolean }): FrameScreens {
	const { navigation, selection, taskSelection } = ctx;
	return {
		list: (
			<TasksList
				scheduled={selection === "scheduled"}
				selectedItemId={ctx.desktop ? taskSelection : null}
				onChange={(value) => (ctx.phone ? navigation.replace : navigation.open)(value ? "/tasks/scheduled" : "/tasks")}
				onOpenItem={(id) => navigation.open(`/tasks/${encodeURIComponent(id)}`)}
				onAddItem={() => navigation.open("/tasks/new")}
				onAddGoal={ctx.preset.addGoal}
			/>
		),
		content: (
			<TaskPage
				taskId={taskSelection}
				session={ctx.chat.itemSession}
				disconnected={ctx.disconnected}
				readActive={!ctx.meOpen && !ctx.sideCover}
				onOpenConversation={(id) => navigation.open(`/messages/${encodeURIComponent(id)}`)}
			/>
		),
	};
}
