/**
 * What an incoming event does to the cache (08 第六节). The table is deliberately explicit: an
 * event either patches a cached row in place or invalidates a parent key. It never refetches
 * everything.
 */
import type { InfiniteData, Query, QueryClient } from "@tanstack/react-query";
import type {
	BotStatusHistory,
	ConnectorFollowUpsResponse,
	ItemDetail,
	ItemSessionResponse,
	Member,
	PersonalRecord,
	PersonalRecordPage,
	PersonalRecordQuery,
	QuotaConfigResponse,
	ServerEvent,
	WatchesResponse,
} from "@yonder/protocol";
import { writeAgentCard } from "../query/agent-cards.ts";
import { keys } from "../query/keys.ts";
import { invalidateMemoryFiles } from "../query/memory-files.ts";
import { timelineSnapshot } from "../query/timeline-snapshot.ts";
import { writeFriendRequest } from "./friend-request-cache.ts";
import { applyLiveCaption, applyLiveItemAdded, applyLiveSources, applyLiveState } from "./live-scene-cache.ts";
import { removeConversation, removeMember, writeConversation, writeMember } from "./member-cache.ts";
import { applyChatHistoryClear, removeMessage, updateMessage, updateRun } from "./message-cache.ts";

export interface EventHandlers {
	onSessionLost?: () => void;
	onMemberUpdated?: (member: Member) => void;
	/** The open conversation is gone (its Bot was deleted): the frame goes back to the list. */
	onConversationRemoved?: (conversationId: string) => void;
	/** A member shown somewhere is gone; the screen that was showing it closes. */
	onMemberRemoved?: (memberId: string) => void;
}

// A revoked source must disappear while access is rechecked, even if the read fails.
// Device presence also emits devices.changed. Leave unrelated lists and details in place.
function resetConnectorRecords(client: QueryClient, deviceChange = false) {
	void client.resetQueries({ queryKey: keys.memory.connectorSources() });
	if (!deviceChange) void client.resetQueries({ queryKey: keys.connectors.followUps() });
	const watches = { queryKey: keys.watches(), exact: true };
	const current = client.getQueryState<WatchesResponse>(watches.queryKey);
	if (current && (current.data?.recordBindings?.length || current.fetchStatus !== "idle")) {
		void client.cancelQueries(watches);
		client.setQueryData<WatchesResponse>(watches.queryKey, (data) => data && { ...data, recordBindings: [] });
		// The other callers already invalidate the parent goals key.
		if (deviceChange) void client.invalidateQueries(watches);
	}
	const custom = (record?: PersonalRecord) => record?.connector?.startsWith("custom:") === true;
	for (const { queryKey, state } of client.getQueryCache().findAll({ queryKey: keys.memory.allRecords() })) {
		const [, , , kind, arg] = queryKey;
		const target = { queryKey, exact: true };
		const pending = state.fetchStatus !== "idle";
		if (kind === "detail") {
			if (
				custom(state.data as PersonalRecord | undefined) ||
				(pending && typeof arg === "string" && arg.startsWith("event:"))
			)
				void client.resetQueries(target);
			continue;
		}
		if (kind !== "list") continue;
		const options = arg as PersonalRecordQuery;
		const data = state.data as InfiniteData<PersonalRecordPage> | undefined;
		const inFlight = pending && !options.mode && (!options.kind || options.kind === "event");
		if (!inFlight && !data?.pages?.some((page) => page.items.some(custom))) continue;
		void client.cancelQueries(target);
		if (data?.pages)
			client.setQueryData(queryKey, {
				...data,
				pages: data.pages.map((page) => ({ ...page, items: page.items.filter((row) => !custom(row)) })),
			});
		// Connectors and reconnect already refresh all records below.
		if (deviceChange) void client.invalidateQueries(target);
	}
}

const pendingRecordRefresh = new WeakSet<Query>();

/** Backfill changes the head of recall. Preserve the reader's position and any page in flight.
 * Once they leave a paginated view, reopen from a fresh head instead of fetching every old cursor. */
function refreshConnectorRecords(client: QueryClient) {
	const cache = client.getQueryCache();
	for (const query of cache.findAll({ queryKey: keys.memory.allRecords() })) {
		const [, , , kind, arg] = query.queryKey;
		if (kind !== "list" || pendingRecordRefresh.has(query)) continue;
		const options = arg as PersonalRecordQuery;
		if (options.view !== "all" || options.mode || (options.kind && options.kind !== "event")) continue;
		const paged = () => ((query.state.data as InfiniteData<PersonalRecordPage> | undefined)?.pages?.length ?? 0) > 1;
		const busy = () => query.state.fetchStatus === "fetching" || (paged() && query.getObserversCount() > 0);
		const refresh = () => {
			if (paged()) cache.remove(query);
			else void client.invalidateQueries({ queryKey: query.queryKey, exact: true });
		};
		if (!busy()) {
			refresh();
			continue;
		}
		pendingRecordRefresh.add(query);
		const unsubscribe = cache.subscribe((event) => {
			if (event.type !== "removed" && event.type !== "observerRemoved" && event.type !== "updated") return;
			if (event.query !== query || (event.type !== "removed" && busy())) return;
			unsubscribe();
			pendingRecordRefresh.delete(query);
			if (event.type === "observerRemoved" || (event.type === "updated" && event.action.type === "success")) refresh();
		});
	}
}

/** A socket can miss events while disconnected; reconcile the currently observed data on open. */
export function reconcileRealtime(queryClient: QueryClient): void {
	resetConnectorRecords(queryClient);
	void queryClient.invalidateQueries({ queryKey: keys.me() });
	void queryClient.invalidateQueries({ queryKey: keys.devices() });
	void queryClient.invalidateQueries({ queryKey: keys.connectors.list() });
	void queryClient.invalidateQueries({ queryKey: keys.skills.all() });
	void queryClient.invalidateQueries({ queryKey: keys.sessions() });
	void queryClient.invalidateQueries({ queryKey: keys.conversations.all() });
	void queryClient.invalidateQueries({ queryKey: keys.messages.root() });
	void queryClient.invalidateQueries({ queryKey: keys.contacts() });
	void queryClient.invalidateQueries({ queryKey: keys.friendRequests.all() });
	// The card is a mirror of server state; a socket that was down may have missed the update that
	// settled it, and the card would otherwise keep showing `pending`.
	void queryClient.invalidateQueries({ queryKey: ["connector-request"] });
	// A card is a mirror of server state; a socket that was down may have missed the update that
	// settled it, and the card would otherwise keep showing `open`.
	void queryClient.invalidateQueries({ queryKey: keys.agentCards.all() });
	void queryClient.invalidateQueries({ queryKey: keys.quota() });
	void queryClient.invalidateQueries({ queryKey: ["usage"] });
	void queryClient.invalidateQueries({ queryKey: keys.goals() });
	void queryClient.invalidateQueries({ queryKey: keys.schedules.all() });
	void queryClient.invalidateQueries({ queryKey: keys.items.all() });
	void queryClient.invalidateQueries({ queryKey: keys.memory.all() });
	void queryClient.invalidateQueries({ queryKey: keys.botStatus.all() });
}

export function applyServerEvent(queryClient: QueryClient, event: ServerEvent, handlers: EventHandlers = {}): void {
	switch (event.type) {
		case "agent-card.updated": {
			writeAgentCard(queryClient, event.card);
			break;
		}
		case "friend_request.updated": {
			writeFriendRequest(queryClient, event.request);
			break;
		}
		case "connector_request.updated": {
			// The payload is the whole view, so the card every endpoint is showing updates in place.
			const queryKey = keys.connectorRequest(event.request.id);
			void queryClient.cancelQueries({ queryKey, exact: true });
			queryClient.setQueryData(queryKey, event.request);
			void queryClient.resetQueries({ queryKey: keys.connectors.followUps() });
			break;
		}
		case "connectors.changed": {
			resetConnectorRecords(queryClient);
			void queryClient.invalidateQueries({ queryKey: keys.memory.allRecords() });
			void queryClient.invalidateQueries({ queryKey: keys.goals() });
			void queryClient.invalidateQueries({ queryKey: keys.connectors.list() });
			break;
		}
		case "devices.changed": {
			resetConnectorRecords(queryClient, true);
			void queryClient.invalidateQueries({ queryKey: keys.devices() });
			void queryClient.invalidateQueries({ queryKey: keys.sessions() });
			break;
		}
		case "device.link.updated": {
			void queryClient.invalidateQueries({ queryKey: keys.devices() });
			void queryClient.invalidateQueries({ queryKey: ["connector-request"] });
			break;
		}
		case "conversation.updated": {
			const cutoff = event.conversation.historyClearedThrough;
			if (cutoff) {
				applyChatHistoryClear(queryClient, event.conversation.id, cutoff);
				void queryClient.resetQueries({ queryKey: keys.connectors.followUps() });
			}
			writeConversation(queryClient, event.conversation);
			void queryClient.invalidateQueries({ queryKey: keys.contacts() });
			break;
		}
		case "conversation.state_changed": {
			void queryClient.invalidateQueries({ queryKey: keys.conversations.list() });
			if (event.itemId) {
				const changed = event.itemId;
				void queryClient.invalidateQueries({
					queryKey: keys.items.all(),
					predicate: (query) =>
						query.queryKey[1] === "detail" &&
						query.queryKey[2] !== changed &&
						Boolean((query.state.data as ItemDetail | undefined)?.executionIds?.includes(changed)),
				});
				void queryClient.invalidateQueries({ queryKey: keys.memory.allRecords() });
				// A brief can finish before the very first response. Invalidating
				// alone would reuse that in-flight read and cache the old result.
				for (const queryKey of [keys.items.lists(), keys.items.detail(event.itemId), keys.botStatus.all()]) {
					void queryClient.cancelQueries({
						queryKey,
						predicate: (query) => query.state.data === undefined && query.isActive(),
					});
					void queryClient.invalidateQueries({
						queryKey,
						predicate: (query) => {
							if (query.queryKey[4] !== "history") return true;
							const data = query.state.data as InfiniteData<BotStatusHistory> | undefined;
							return !!data?.pages.some((page) =>
								page.items?.some((item) => item.id === changed || item.executionIds?.includes(changed)),
							);
						},
					});
				}
				// The session query is keyed by the item id; HEAD also refreshes the chat that changed.
				void queryClient.invalidateQueries({ queryKey: keys.items.session(event.itemId) });
				void queryClient.invalidateQueries({ queryKey: keys.items.session(event.conversationId) });
				void queryClient.invalidateQueries({ queryKey: keys.messages.all(event.conversationId) });
			}
			break;
		}
		case "conversation.removed": {
			// The conversation left this account's list: the row, its cached history and any open view go
			// with it (19 第三节). The handler is how the frame returns to the message list.
			removeConversation(queryClient, event.conversationId);
			void queryClient.resetQueries({ queryKey: keys.connectors.followUps() });
			void queryClient.invalidateQueries({ queryKey: keys.memory.allRecords() });
			handlers.onConversationRemoved?.(event.conversationId);
			break;
		}
		case "member.updated": {
			// The payload is the whole member: it replaces the copy in the profile, the contacts, the
			// conversation rows and, when it is the account's Bot, `me.bot`. No request is needed.
			writeMember(queryClient, event.member);
			handlers.onMemberUpdated?.(event.member);
			break;
		}
		case "member.removed": {
			// A deleted Bot: drop it from every cached conversation and from contacts, so no row keeps
			// offering a chat with something that is gone.
			removeMember(queryClient, event.memberId);
			handlers.onMemberRemoved?.(event.memberId);
			break;
		}
		case "session.revoked": {
			handlers.onSessionLost?.();
			break;
		}
		case "quota.updated": {
			if (event.quota.membership && !event.quota.membership.checkout) {
				void queryClient.invalidateQueries({ queryKey: keys.quota(), exact: true });
			} else queryClient.setQueryData(keys.quota(), event.quota);
			void queryClient.invalidateQueries({ queryKey: keys.ledger() });
			void queryClient.invalidateQueries({ queryKey: ["usage"] });
			void queryClient.invalidateQueries({ queryKey: keys.invite() });
			break;
		}
		case "quota.config_changed": {
			// The catalog is shared and versioned. A copy that is still the announced version stays;
			// any other copy is dropped, so the next balance naming the new version fetches once.
			const cached = queryClient.getQueryData<QuotaConfigResponse>(keys.quotaConfig());
			if (cached && cached.version !== event.version) queryClient.removeQueries({ queryKey: keys.quotaConfig() });
			break;
		}
		case "message.created":
		case "message.updated": {
			updateMessage(queryClient, event.message);
			const followUps = keys.connectors.followUps();
			const { id, replyToId, clientNonce } = event.message;
			if (
				queryClient
					.getQueryData<ConnectorFollowUpsResponse>(followUps)
					?.items.some(
						(item) =>
							item.messageId === id ||
							(item.kind !== "continuation" && item.messageId === replyToId && item.clientNonce === clientNonce),
					)
			)
				void queryClient.resetQueries({ queryKey: followUps });
			if (
				event.type === "message.updated" &&
				(event.message.recalled || event.message.editedAt || event.message.meeting)
			)
				void queryClient.invalidateQueries({ queryKey: keys.memory.allRecords() });
			if (event.message.meeting) {
				void queryClient.invalidateQueries({ queryKey: keys.items.lists() });
				if (event.type === "message.updated") {
					const { id } = event.message.meeting;
					void queryClient.invalidateQueries({ queryKey: keys.items.detail(id) });
					void queryClient.invalidateQueries({ queryKey: keys.meetings.detail(id) });
				}
			}
			if (event.message.outwardRequest?.owner) void queryClient.invalidateQueries({ queryKey: keys.items.all() });
			if (event.type === "message.created" && event.message.outwardRequest)
				void queryClient.invalidateQueries({ queryKey: keys.messages.latest(event.message.conversationId) });
			if (event.type === "message.created" && event.message.outwardRequest?.result)
				void queryClient.invalidateQueries({ queryKey: keys.conversations.list() });
			break;
		}
		case "message.removed": {
			// The server deleted a row it had reserved for a run and never filled (an empty reply slot).
			// Drop it by id so no bubble, divider or unread count is left behind.
			removeMessage(queryClient, event.conversationId, event.messageId);
			if (
				queryClient
					.getQueryData<ConnectorFollowUpsResponse>(keys.connectors.followUps())
					?.items.some((item) => item.messageId === event.messageId)
			)
				void queryClient.resetQueries({ queryKey: keys.connectors.followUps() });
			break;
		}
		case "run.updated": {
			if (event.run.messageId) updateRun(queryClient, event.run);
			const finished = ["completed", "failed", "cancelled"].includes(event.run.status);
			if (finished) {
				void queryClient.invalidateQueries({ queryKey: keys.skills.all() });
				if (!event.run.messageId && !event.run.userMessageId)
					void queryClient.invalidateQueries({ queryKey: keys.items.all() });
			}
			// A user-created item's id is its private conversation id. Its chat runs carry the same
			// message ids as other chat runs, so refresh the item for a queued or settled reply.
			if (
				(finished || event.run.status === "queued") &&
				queryClient.getQueryData<ItemSessionResponse>(keys.items.session(event.run.conversationId))
			) {
				void queryClient.invalidateQueries({ queryKey: keys.items.detail(event.run.conversationId) });
				void queryClient.invalidateQueries({ queryKey: keys.items.lists() });
			}
			break;
		}
		case "subtask.updated": {
			void queryClient.invalidateQueries({ queryKey: keys.memory.allRecords() });
			// A task's state changed. The items page lists it and may have its detail open; the row
			// carries fields the event does not (the source, the state as the item maps it), so the
			// two queries are refetched rather than patched.
			void queryClient.invalidateQueries({ queryKey: keys.items.all() });
			break;
		}
		case "goals.changed":
		case "schedule.changed": {
			void queryClient.resetQueries({ queryKey: keys.connectors.followUps() });
			// Invalidation alone reuses a first fetch with no cached data, even if it predates the change.
			if (event.type === "schedule.changed") {
				void queryClient.invalidateQueries({ queryKey: keys.memory.allRecords() });
				for (const queryKey of [keys.schedules.detail(event.schedule.id), keys.schedules.list(), keys.watches()])
					void queryClient.cancelQueries({ queryKey, exact: true });
			}
			void queryClient.invalidateQueries({ queryKey: keys.goals() });
			// The plan list carries next times and recent results, so it is refetched rather than patched.
			void queryClient.invalidateQueries({ queryKey: keys.schedules.all() });
			break;
		}
		case "memory.changed": {
			if (event.source === "connector") refreshConnectorRecords(queryClient);
			else void queryClient.invalidateQueries({ queryKey: keys.memory.allRecords() });
			for (const [queryKey, data] of queryClient.getQueriesData({ queryKey: keys.memory.days() })) {
				const oldest = timelineSnapshot(data)?.pages.at(-1)?.nextCursor;
				// A day before the loaded cursor will be fresh when the user fetches that page.
				if (event.dates?.some((date) => !oldest || date >= oldest))
					void queryClient.invalidateQueries({ queryKey, exact: true });
			}
			if (event.paths?.length) void invalidateMemoryFiles(queryClient, event.paths);
			break;
		}
		case "meeting.live.state": {
			// A pause, resume or end from any device: patch the open scene so every panel follows at once.
			applyLiveState(queryClient, event);
			break;
		}
		case "meeting.live.source": {
			// A device joined, changed role or left: the payload is the whole source list.
			applyLiveSources(queryClient, event);
			break;
		}
		case "meeting.live.item": {
			// A new photo, clip or transcript segment: place it on the timeline without a poll.
			applyLiveItemAdded(queryClient, event);
			break;
		}
		case "meeting.live.caption": {
			applyLiveCaption(queryClient, event);
			break;
		}
	}
}
