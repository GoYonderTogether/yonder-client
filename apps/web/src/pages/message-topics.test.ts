import type { CachedMessage } from "@yonder/ui-data";
import { expect, test } from "vitest";
import { messageTopics } from "./message-topics.ts";

const row = (id: string, ids: string[], userMessageId = id) =>
	({
		id,
		run: { userMessageId, activity: ids.map((key) => ({ ref: { kind: "item", id: key, title: key } })) },
	}) as unknown as CachedMessage;

test("only adjacent repetitions are hidden and their explicit quote destination stays intact", () => {
	const topics = messageTopics([row("a", ["one"]), row("b", ["one"], "a"), row("c", []), row("d", ["one"])]);
	expect([...topics.repeated.keys()]).toEqual(["b"]);
	expect(topics.single("b")?.id).toBe("one");
});

test("a message shared by two items cannot silently route a reply to the first item", () => {
	const topics = messageTopics([row("a", []), row("b", ["one"], "a"), row("c", ["two"], "a")]);
	expect(topics.single("a")).toBeUndefined();
	expect(topics.single("b")?.id).toBe("one");
	expect(topics.single("c")?.id).toBe("two");
});
