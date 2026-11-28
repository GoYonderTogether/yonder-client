// @vitest-environment jsdom
import type { Message } from "@yonder/protocol";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";

const mock = vi.hoisted(() => ({
	mark: vi.fn(),
	show: () => {},
	hide: () => {},
	ticks: [] as (() => void)[],
	end: 200,
}));
vi.mock("@tarojs/taro", () => ({
	default: {
		nextTick: (callback: () => void) => mock.ticks.push(callback),
		createSelectorQuery: () => ({
			select: () => ({ boundingClientRect: () => {} }),
			exec: (callback: (rects: object[]) => void) =>
				callback([
					{ height: 100, top: 0, bottom: 100 },
					{ top: mock.end, bottom: mock.end },
				]),
		}),
	},
	useDidShow: (callback: () => void) => {
		mock.show = callback;
	},
	useDidHide: (callback: () => void) => {
		mock.hide = callback;
	},
}));
vi.mock("../../lib/runtime", () => ({ api: { markConversationRead: mock.mark } }));

import { useVisibleRead } from "./use-visible-read";

let read: ReturnType<typeof useVisibleRead>;
function Probe({
	id,
	personId,
	items,
	following,
}: {
	id: string;
	personId: string;
	items: Message[];
	following: boolean;
}) {
	read = useVisibleRead(id, personId, items, following);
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

test("a content tap marks the current snapshot and shares retry and deduplication with scrolling", async () => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	const root = createRoot(document.createElement("div"));
	const render = (items: Message[], following: boolean, id = "a", personId = "reader") =>
		act(async () => root.render(createElement(Probe, { id, personId, items, following })));
	let finish: () => void = () => {};
	mock.mark
		.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					finish = resolve;
				}),
		)
		.mockRejectedValueOnce(new Error("offline"))
		.mockResolvedValue(undefined);
	try {
		await render([message], false);
		read.markRead();
		expect(mock.mark).not.toHaveBeenCalled();
		await act(async () => mock.show());
		await act(async () => read.reportEnd());
		expect(mock.mark).not.toHaveBeenCalled();
		read.markRead();
		read.markRead();
		expect(mock.mark.mock.calls).toEqual([["a", "first"]]);

		const next = { ...message, id: "second", createdAt: "2026-11-28T00:00:01Z" };
		await render([message, next], false);
		expect(mock.mark.mock.calls).toEqual([["a", "first"]]);
		await act(async () => read.markRead());
		await act(async () => read.markRead());
		await act(async () => finish());
		read.markRead();
		expect(mock.mark.mock.calls).toEqual([
			["a", "first"],
			["a", "second"],
			["a", "second"],
		]);

		const another = { ...next, id: "third", conversationId: "b" };
		await render([another], true, "b", "another-reader");
		for (const callback of mock.ticks.splice(0)) callback();
		expect(mock.mark).toHaveBeenCalledTimes(3);
		mock.end = 95;
		await act(async () => read.reportEnd());
		for (const callback of mock.ticks.splice(0)) callback();
		read.markRead();
		expect(mock.mark.mock.calls.at(-1)).toEqual(["b", "third"]);
		expect(mock.mark).toHaveBeenCalledTimes(4);
		await act(async () => mock.hide());
		await render([{ ...another, id: "hidden" }], true, "b", "another-reader");
		read.markRead();
		expect(mock.mark).toHaveBeenCalledTimes(4);
	} finally {
		await act(async () => root.unmount());
	}
});
