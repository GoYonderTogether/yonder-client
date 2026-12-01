import { QueryClient } from "@tanstack/react-query";
import { expect, test } from "vitest";
import { keys } from "../query/keys.ts";
import { applyServerEvent } from "./events.ts";

const row = (id: string) => ({
	id,
	conversationId: "main",
	senderId: "bot",
	senderKind: "bot" as const,
	type: "text" as const,
	body: id === "kept" ? "hi" : "",
	attachments: [],
	replyToId: null,
	createdAt: "2026-12-01T00:00:00Z",
	editedAt: null,
	streaming: false,
	version: 1,
});

test("message.removed drops the row by id and leaves the others", () => {
	const client = new QueryClient();
	const key = keys.messages.latest("main");
	client.setQueryData(key, {
		pages: [{ items: [row("kept"), row("slot")], nextCursor: null, hasMore: false }],
		pageParams: [undefined],
	});
	applyServerEvent(client, {
		type: "message.removed",
		eventId: "removed-event",
		at: "2026-12-01T00:00:01Z",
		conversationId: "main",
		messageId: "slot",
	});
	const after = client.getQueryData<{ pages: { items: { id: string }[] }[] }>(key);
	expect(after?.pages[0]?.items.map((item) => item.id)).toEqual(["kept"]);
	client.clear();
});
