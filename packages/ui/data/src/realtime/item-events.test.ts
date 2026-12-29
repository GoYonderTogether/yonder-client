import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { expect, test } from "vitest";
import { keys } from "../query/keys.ts";
import { applyServerEvent } from "./events.ts";

test("task mutations refresh only the affected task and conversation history", () => {
	const client = new QueryClient();
	const changed = [
		keys.items.list(null),
		keys.botStatus.view("bot", null, "today"),
		keys.items.detail("meeting"),
		keys.items.session("task"),
		keys.messages.latest("task"),
		keys.messages.page("task", "older"),
	];
	const unrelated = [keys.items.detail("other"), keys.messages.latest("other")];
	for (const key of [...changed, ...unrelated]) client.setQueryData(key, {});
	applyServerEvent(client, {
		type: "conversation.state_changed",
		eventId: "archived",
		at: "2026-11-21T00:00:00Z",
		conversationId: "task",
		itemId: "meeting",
	});
	for (const key of changed) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
	for (const key of unrelated) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
	client.clear();
});

test("an outcome arriving during the initial read cannot leave an old summary in place", async () => {
	const client = new QueryClient();
	const keysToRead = [keys.items.detail("a"), keys.items.list(null), keys.botStatus.view("bot", null, "today")];
	let finish!: (value: string) => void;
	const earlier = new Promise<string>((resolve) => {
		finish = resolve;
	});
	const observers = keysToRead.map((queryKey) => {
		let first = true;
		const observer = new QueryObserver(client, {
			queryKey,
			queryFn: () => {
				if (!first) return "latest";
				first = false;
				return earlier;
			},
		});
		return observer.subscribe(() => {});
	});
	applyServerEvent(client, {
		type: "conversation.state_changed",
		conversationId: "home",
		itemId: "a",
		eventId: "outcome",
		at: "2026-12-29T10:00:00Z",
	});
	finish("obsolete");
	await earlier;
	await new Promise((resolve) => setTimeout(resolve, 0));
	for (const key of keysToRead) expect(client.getQueryData(key)).toBe("latest");
	for (const unsubscribe of observers) unsubscribe();
	client.clear();
});

test("updates to older outcomes only invalidate the matching history", () => {
	const client = new QueryClient();
	const first = [...keys.botStatus.view("bot", null, "today"), "history", "first"];
	const other = [...keys.botStatus.view("bot", null, "today"), "history", "other"];
	client.setQueryData(first, { pages: [{ items: [{ id: "a" }] }] });
	client.setQueryData(other, { pages: [{ items: [{ id: "b" }] }] });
	applyServerEvent(client, {
		type: "conversation.state_changed",
		conversationId: "home",
		itemId: "a",
		eventId: "brief",
		at: "2026-12-29T10:00:00Z",
	});
	expect(client.getQueryState(first)?.isInvalidated).toBe(true);
	expect(client.getQueryState(other)?.isInvalidated).toBe(false);
	client.clear();
});

test("a change to one run refreshes the open sibling and older item list", () => {
	const client = new QueryClient();
	const sibling = keys.items.detail("sibling");
	const history = [...keys.botStatus.view("bot", null, "today"), "history", "cursor"];
	const row = { id: "root", executionIds: ["root", "sibling", "waiting"] };
	client.setQueryData(sibling, row);
	client.setQueryData(history, { pages: [{ items: [row] }] });
	applyServerEvent(client, {
		type: "conversation.state_changed",
		eventId: "reply",
		at: "2026-11-21T00:00:00Z",
		conversationId: "chat",
		itemId: "waiting",
	});
	for (const key of [sibling, history]) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
	client.clear();
});
