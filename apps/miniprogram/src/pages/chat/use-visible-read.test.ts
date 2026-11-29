// @vitest-environment jsdom
import type { Message } from "@yonder/protocol";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";

const mock = vi.hoisted(() => ({
	mark: vi.fn(),
	show: () => {},
	hide: () => {},
}));
vi.mock("@tarojs/taro", () => ({
	useDidShow: (callback: () => void) => {
		mock.show = callback;
	},
	useDidHide: (callback: () => void) => {
		mock.hide = callback;
	},
}));
vi.mock("../../lib/runtime", () => ({ api: { markConversationRead: mock.mark } }));

import { useVisibleRead } from "./use-visible-read";

function Probe({
	id,
	personId,
	items,
	state,
}: {
	id: string;
	personId: string;
	items: Message[];
	state: Parameters<typeof useVisibleRead>[3];
}) {
	useVisibleRead(id, personId, items, state);
	return null;
}

const message: Message = {
	id: "first",
	conversationId: "a",
	senderId: "other",
	senderKind: "person",
	type: "text",
	body: "Hello",
	attachments: [],
	replyToId: null,
	createdAt: "2026-11-28T00:00:00Z",
	editedAt: null,
	streaming: false,
	version: 1,
};

test("a foreground chat marks unread messages after sync regardless of scrolling", async () => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	const root = createRoot(document.createElement("div"));
	const render = (items: Message[], loaded: boolean, unread = true, id = "a", personId = "reader") =>
		act(async () => root.render(createElement(Probe, { id, personId, items, state: { loaded, unread } })));
	const next = { ...message, id: "second", createdAt: "2026-11-28T00:00:01Z" };
	const own = { ...message, id: "own", senderId: "reader", createdAt: "2026-11-28T00:00:02Z" };
	const items = [message, next, own];
	mock.mark.mockResolvedValue(undefined);
	try {
		await render(items, true);
		expect(mock.mark).not.toHaveBeenCalled();
		await render(items, false);
		await act(async () => mock.show());
		expect(mock.mark).not.toHaveBeenCalled();
		await render(items, true, false);
		expect(mock.mark).not.toHaveBeenCalled();
		await render(items, true);
		expect(mock.mark.mock.calls).toEqual([["a", "second"]]);
		await render([...items], true);
		expect(mock.mark).toHaveBeenCalledTimes(1);

		await act(async () => mock.hide());
		const another = { ...next, id: "third", conversationId: "b" };
		await render([another], true, true, "b", "another-reader");
		expect(mock.mark).toHaveBeenCalledTimes(1);
		mock.mark.mockRejectedValueOnce(new Error("offline"));
		await act(async () => mock.show());
		await act(async () => mock.hide());
		await act(async () => mock.show());
		await render([another], true, true, "b", "another-reader");
		expect(mock.mark.mock.calls).toEqual([
			["a", "second"],
			["b", "third"],
			["b", "third"],
		]);
	} finally {
		await act(async () => root.unmount());
	}
});
