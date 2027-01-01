import { MemoryList, MemoryPage, TaskPage, TasksList } from "../lazy-tabs.ts";
import type { FrameScreenContext, FrameScreens } from "./context.ts";

/** 「记忆」: the memory home and its files; the list and the page are one tree. */
export function memoryScreens(ctx: FrameScreenContext): FrameScreens {
	return {
		list: <MemoryList view={ctx.memoryView} />,
		content: <MemoryPage view={ctx.memoryView} onFileDirtyChange={ctx.onMemoryDirty} />,
	};
}

export function tasksScreens(ctx: FrameScreenContext & { phone: boolean }): FrameScreens {
	const { navigation, taskSelection } = ctx;
	const watches = (
		<TasksList
			onOpenItem={(id) => navigation.open(`/tasks/${encodeURIComponent(id)}`)}
			onAddGoal={ctx.preset.addGoal}
			onManage={() => navigation.open("/me/connectors", { fromTaskSources: true })}
		/>
	);
	if (!taskSelection) return ctx.phone ? { list: watches, content: null } : { list: null, content: watches };
	return {
		list: watches,
		content: (
			<TaskPage
				taskId={taskSelection}
				session={ctx.chat.itemSession}
				readOnly={ctx.chat.taskReadOnly}
				contacts={ctx.contacts}
				disconnected={ctx.disconnected}
				readActive={!ctx.meOpen && !ctx.sideCover}
				onOpenConversation={(id) => navigation.open(`/messages/${encodeURIComponent(id)}`)}
			/>
		),
	};
}
