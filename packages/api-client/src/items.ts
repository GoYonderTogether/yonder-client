import type {
	BriefResponse,
	CreateItemRequest,
	CreateItemResponse,
	DispatchSubtaskRequest,
	DispatchSubtaskResponse,
	ItemDetail,
	ItemListResponse,
	ItemSessionResponse,
	ItemSource,
	ItemState,
	ItemSummary,
	LocalTaskResultRequest,
	SearchSubtaskDetailResponse,
	UpdateItemRequest,
	UpdateSubtaskRequest,
} from "@yonder/protocol";
import { chatWrite } from "./chat-write.ts";
import type { ApiClient } from "./client.ts";

/** The items page: one merged list over the sources, its detail, and a subtask's lifecycle. */
export function itemEndpoints(client: ApiClient) {
	function items(
		cursor?: string,
		options: {
			limit?: number;
			botId?: string;
			activeSubtasks?: boolean;
			/** `"only"` is the folded 已归档 section; `true` is the same filter expressed as a flag. */
			archived?: "only" | boolean;
			/** One or more item states, comma-joined on the wire. */
			state?: ItemState | ItemState[];
			/** One source, or several, comma-joined on the wire. */
			source?: ItemSource | ItemSource[];
			/** The client that dispatched a subtask ("claude-code", …). */
			sourceClient?: string;
		} = {},
		signal?: AbortSignal,
	): Promise<ItemListResponse> {
		const query = new URLSearchParams();
		if (cursor) query.set("cursor", cursor);
		if (options.limit !== undefined) query.set("limit", String(options.limit));
		if (options.botId) query.set("botId", options.botId);
		if (options.activeSubtasks) query.set("activeSubtasks", "1");
		// The server accepts both spellings: `archived=only` is HEAD's folded section, `archived=1` is
		// the row-level archive filter. Send each caller's own spelling through unchanged.
		if (options.archived) query.set("archived", options.archived === "only" ? "only" : "1");
		if (options.state) query.set("state", Array.isArray(options.state) ? options.state.join(",") : options.state);
		if (options.source) query.set("source", Array.isArray(options.source) ? options.source.join(",") : options.source);
		if (options.sourceClient) query.set("sourceClient", options.sourceClient);
		const search = query.toString();
		return client.request(`/v1/items${search ? `?${search}` : ""}`, signal ? { signal } : {});
	}
	return {
		items,
		briefItem(id: string): Promise<BriefResponse> {
			return client.request(`/v1/items/${encodeURIComponent(id)}/brief`, { method: "POST" });
		},
		briefMessage(conversationId: string, messageId: string): Promise<BriefResponse> {
			return client.request(`/v1/conversations/${encodeURIComponent(conversationId)}/brief`, {
				method: "POST",
				body: { messageId },
			});
		},
		unreadItems(signal?: AbortSignal): Promise<{ items: { itemId: string; unreadCount: number }[] }> {
			return client.request("/v1/items/unread", signal ? { signal } : {});
		},
		async activeBotSubtasks(botId: string, signal?: AbortSignal): Promise<ItemSummary[]> {
			const active: ItemSummary[] = [];
			let cursor: string | undefined;
			do {
				const page = await items(cursor, { botId, activeSubtasks: true, limit: 100 }, signal);
				active.push(...page.items);
				cursor = page.nextCursor ?? undefined;
			} while (cursor);
			return active;
		},
		item(id: string): Promise<ItemDetail> {
			return client.request(`/v1/items/${encodeURIComponent(id)}`);
		},
		openItemSession(id: string): Promise<ItemSessionResponse> {
			return client.request(`/v1/items/${encodeURIComponent(id)}/session`, { body: {} });
		},
		renameItemSession(id: string, title: string): Promise<ItemSessionResponse> {
			return client.request(`/v1/items/${encodeURIComponent(id)}/session`, { method: "PATCH", body: { title } });
		},
		updateItem(id: string, body: UpdateItemRequest): Promise<{ ok: true }> {
			return client.request(`/v1/items/${encodeURIComponent(id)}`, { method: "PATCH", body });
		},
		deleteItem(id: string): Promise<{ ok: true }> {
			return client.request(`/v1/items/${encodeURIComponent(id)}`, { method: "DELETE" });
		},
		updateUpcomingItem(id: string, body: UpdateItemRequest): Promise<{ ok: true }> {
			return client.request(`/v1/schedules/${encodeURIComponent(id)}/item`, { method: "PATCH", body });
		},
		deleteUpcomingItem(id: string): Promise<{ ok: true }> {
			return client.request(`/v1/schedules/${encodeURIComponent(id)}/item`, { method: "DELETE" });
		},
		createItem(body: CreateItemRequest): Promise<CreateItemResponse> {
			return chatWrite(client, "/v1/items", { body, idempotencyKey: body.clientNonce });
		},
		shareLocalTaskResult(body: LocalTaskResultRequest, signal?: AbortSignal): Promise<{ ok: true }> {
			return client.request("/v1/items/local-result", { body, ...(signal ? { signal } : {}) });
		},
		/** Dispatch a task straight into the shared items system, without a parent chat run. */
		dispatchSubtask(body: DispatchSubtaskRequest): Promise<DispatchSubtaskResponse> {
			return chatWrite(client, "/v1/subtasks", {
				body,
				...(body.clientNonce ? { idempotencyKey: body.clientNonce } : {}),
			});
		},
		/** Change a running, paused or waiting subtask's requirement. */
		updateSubtask(id: string, body: UpdateSubtaskRequest): Promise<ItemSummary> {
			return client.request(`/v1/items/${encodeURIComponent(id)}/update`, { body });
		},
		/** Keyword search over a subtask's saved record; no model call. */
		searchSubtask(id: string, query: string): Promise<SearchSubtaskDetailResponse> {
			return client.request(`/v1/items/${encodeURIComponent(id)}/search?q=${encodeURIComponent(query)}`);
		},
		cancelItem(id: string): Promise<ItemSummary> {
			return client.request(`/v1/items/${encodeURIComponent(id)}/cancel`, { body: {} });
		},
		pauseItem(id: string): Promise<ItemSummary> {
			return client.request(`/v1/items/${encodeURIComponent(id)}/pause`, { body: {} });
		},
		resumeItem(id: string): Promise<ItemSummary> {
			return client.request(`/v1/items/${encodeURIComponent(id)}/resume`, { body: {} });
		},
		transferItem(id: string, botId: string): Promise<ItemSummary> {
			return client.request(`/v1/items/${encodeURIComponent(id)}/transfer`, { body: { botId } });
		},
	};
}
