import type { CachedMessage } from "@yonder/ui-data";
import { expect, test } from "vitest";
import { messageTopics } from "./message-topics.ts";

const row = (id: string, ids: string[], userMessageId = id) =>
	({
		id,
		run: { userMessageId, activity: ids.map((key) => ({ ref: { kind: "item", id: key, title: key } })) },
	}) as unknown as CachedMessage;

test("adjacent and repeated references keep a single destination per message", () => {
	const topics = messageTopics([row("a", ["one"]), row("b", ["one", "one"], "a"), row("c", []), row("d", ["one"])]);
	expect(topics.all("a").map((topic) => topic.id)).toEqual(["one"]);
	expect(topics.single("b")?.id).toBe("one");
});

test("a message shared by two items cannot silently route a reply to the first item", () => {
	const topics = messageTopics([row("a", []), row("b", ["one", "one"], "a"), row("c", ["two"], "a")]);
	expect(topics.single("a")).toBeUndefined();
	expect(topics.all("a").map((topic) => topic.id)).toEqual(["one", "two"]);
	expect(topics.single("b")?.id).toBe("one");
	expect(topics.single("c")?.id).toBe("two");
});
