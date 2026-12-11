import type { Endpoints } from "@yonder/api-client";
import type { DispatchSubtaskRequest, ItemDetail, ItemListResponse, ItemState } from "@yonder/protocol";
import { checkSession, failure, type McpOutcome, type McpSession } from "./desktop-bot-mcp-shared.ts";

/** The task tools of the local Bot MCP: dispatch, read, and drive one task. */
export type BotMcpTasksTool =
	| { name: "dispatch_subtask"; arguments: DispatchSubtaskRequest }
	| {
			name: "list_tasks";
			arguments: {
				botId?: string;
				state?: string;
				source?: string;
				sourceClient?: string;
				includeArchived?: boolean;
				cursor?: string;
				limit?: number;
			};
	  }
	| { name: "get_task"; arguments: { taskId: string } }
	| {
			name: "manage_task";
			arguments: {
				action: "pause" | "resume" | "cancel" | "update" | "detail";
				taskId: string;
				instruction?: string;
				strategy?: "interrupt" | "enqueue";
				query?: string;
			};
	  };

type TasksApi = Pick<
	Endpoints,
	"dispatchSubtask" | "items" | "item" | "pauseItem" | "resumeItem" | "cancelItem" | "updateSubtask" | "searchSubtask"
>;

const TASK_PREFIXES = ["run", "srn", "mtg", "owr", "cnv"] as const;

/** An item id is one of the five sources' own ids, written in full. */
function isItemId(value: string): boolean {
	return TASK_PREFIXES.some((prefix) => new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`).test(value));
}

export function createBotMcpTasks({ api, personId, signal, isSignedIn }: McpSession & { api: TasksApi }) {
	const session: McpSession = { api: api as Endpoints, personId, signal, isSignedIn };

	async function listTasks(args: {
		botId?: string;
		state?: string;
		source?: string;
		sourceClient?: string;
		includeArchived?: boolean;
		cursor?: string;
		limit?: number;
	}): Promise<ItemListResponse> {
		const states = args.state
			?.split(",")
			.map((state) => state.trim())
			.filter(Boolean) as ItemState[] | undefined;
		return api.items(args.cursor, {
			...(args.limit === undefined ? {} : { limit: args.limit }),
			...(args.botId ? { botId: args.botId } : {}),
			...(states?.length ? { state: states } : {}),
			...(args.source ? { source: args.source as "subtask" } : {}),
			...(args.sourceClient ? { sourceClient: args.sourceClient } : {}),
			...(args.includeArchived ? { archived: true } : {}),
		});
	}

	/** One item's detail, minus anything that points at the owner's private memory files. */
	function detail(id: string): Promise<ItemDetail> {
		return api.item(id);
	}

	return async (tool: BotMcpTasksTool): Promise<McpOutcome> => {
		try {
			checkSession(session);
			if (tool.name === "dispatch_subtask") {
				const dispatched = await api.dispatchSubtask(tool.arguments);
				checkSession(session);
				return { result: { ...dispatched } };
			}
			if (tool.name === "list_tasks") {
				const page = await listTasks(tool.arguments);
				checkSession(session);
				return { result: { items: page.items, nextCursor: page.nextCursor } };
			}
			const { taskId } = tool.arguments;
			if (!isItemId(taskId)) return { error: "Invalid task ID." };
			if (tool.name === "get_task") {
				const item = await detail(taskId);
				checkSession(session);
				// The task's own result and steps; never a memory file's contents.
				return { result: { ...item, files: item.files ?? [] } };
			}
			switch (tool.arguments.action) {
				// Pause and update take effect at the task's next step, so the row still says
				// `running` the moment they return. The answer says so instead of implying the
				// state already changed; `get_task` reports when it actually has.
				case "pause":
					return {
						result: {
							taskId,
							item: await api.pauseItem(taskId),
							note: "Pause takes effect at the task's next step; poll get_task for state=paused.",
						},
					};
				case "resume":
					return { result: { taskId, item: await api.resumeItem(taskId) } };
				case "cancel":
					return { result: { taskId, item: await api.cancelItem(taskId) } };
				case "update": {
					const instruction = tool.arguments.instruction;
					if (!instruction?.trim()) return { error: "An update needs the new requirement." };
					const item = await api.updateSubtask(taskId, {
						instruction,
						...(tool.arguments.strategy ? { strategy: tool.arguments.strategy } : {}),
					});
					checkSession(session);
					return {
						result: {
							taskId,
							item,
							note: "The new requirement applies at the task's next step.",
						},
					};
				}
				case "detail": {
					const query = tool.arguments.query;
					if (!query?.trim()) return { error: "A search needs the words to look for." };
					const matches = await api.searchSubtask(taskId, query);
					checkSession(session);
					return { result: { ...matches } };
				}
			}
		} catch (error) {
			return failure(session, error, "Yonder could not complete this task operation.");
		}
	};
}
