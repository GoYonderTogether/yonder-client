// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { useState } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	canAttachReadingSource,
	classifyReadingSourceContext,
	FileQuoteHost,
	ReadingSourceChip,
	type ReadingSourceChipProps,
	type ReadingSourceItem,
	ReadingSourceProvider,
	useReadingSource,
} from "./reading-source.tsx";

type ObserverEntry = { target: Element; isIntersecting: boolean };

class MockIntersectionObserver {
	static instances: MockIntersectionObserver[] = [];
	readonly callback: (entries: ObserverEntry[]) => void;
	readonly elements = new Set<Element>();

	constructor(callback: (entries: ObserverEntry[]) => void) {
		this.callback = callback;
		MockIntersectionObserver.instances.push(this);
	}

	observe(target: Element) {
		this.elements.add(target);
	}

	unobserve(target: Element) {
		this.elements.delete(target);
	}

	disconnect() {
		this.elements.clear();
	}

	emit(targets: Element[], isIntersecting = true) {
		this.callback(targets.map((target) => ({ target, isIntersecting })));
	}
}

function getLatestObserver(): MockIntersectionObserver {
	const observer = MockIntersectionObserver.instances.at(-1);
	if (!observer) throw new Error("IntersectionObserver was not created");
	return observer;
}

const originalIntersectionObserver = globalThis.IntersectionObserver;

beforeEach(() => {
	MockIntersectionObserver.instances = [];
	globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver;
});

afterEach(() => {
	globalThis.IntersectionObserver = originalIntersectionObserver;
});

function SourceNode({ id, item }: { id: string; item: ReadingSourceItem }) {
	const register = useReadingSource();
	return (
		<div data-testid={id} ref={register(item.label, item.text, item.picked)}>
			{item.text}
		</div>
	);
}

function Harness({
	items,
	host = "document",
	chipProps,
	onQuote = () => {},
}: {
	items: Array<{ id: string; item: ReadingSourceItem }>;
	host?: "document" | "timeline" | "missing";
	chipProps?: Partial<ReadingSourceChipProps>;
	onQuote?: ReadingSourceChipProps["onQuote"];
}) {
	const [i18n] = useState(() => createI18n("zh-CN"));
	return (
		<I18nextProvider i18n={i18n}>
			<ReadingSourceProvider>
				<header>{host !== "missing" && <FileQuoteHost timeline={host === "timeline"} />}</header>
				{items.map(({ id, item }) => (
					<SourceNode key={id} id={id} item={item} />
				))}
				<footer>
					<ReadingSourceChip
						placement={host === "timeline" ? "timeline" : "document"}
						onQuote={onQuote}
						conversationId="conv-main"
						conversationKind="direct"
						isMainBot
						inPage
						disabled={false}
						{...chipProps}
					/>
				</footer>
			</ReadingSourceProvider>
		</I18nextProvider>
	);
}

describe("classifyReadingSourceContext (8 contexts)", () => {
	const entryPicked: ReadingSourceItem = { label: "时间线", text: "今天开会确认方案", picked: true };
	const listItem: ReadingSourceItem = { label: "时间线", text: "浏览中的条目", picked: false };
	const fileParagraph: ReadingSourceItem = { label: "会议纪要", text: "第一段正文", picked: undefined };

	test("classifies main-chat when not inPage", () => {
		expect(
			classifyReadingSourceContext({
				inPage: false,
				isMainBot: true,
				conversationKind: "direct",
				sources: [entryPicked],
			}),
		).toBe("main-chat");
	});

	test("classifies group-visitor for group or visit conversations", () => {
		expect(
			classifyReadingSourceContext({
				inPage: true,
				conversationKind: "group",
				sources: [entryPicked],
			}),
		).toBe("group-visitor");
		expect(
			classifyReadingSourceContext({
				inPage: true,
				conversationKind: "direct",
				hasVisit: true,
				sources: [fileParagraph],
			}),
		).toBe("group-visitor");
	});

	test("classifies date-or-list when empty or only unpicked visible items", () => {
		expect(
			classifyReadingSourceContext({
				inPage: true,
				isMainBot: true,
				conversationKind: "direct",
				sources: [],
			}),
		).toBe("date-or-list");
		expect(
			classifyReadingSourceContext({
				inPage: true,
				isMainBot: true,
				conversationKind: "direct",
				sources: [listItem],
			}),
		).toBe("date-or-list");
	});

	test("classifies entry-detail when a source is explicitly picked", () => {
		expect(
			classifyReadingSourceContext({
				inPage: true,
				isMainBot: true,
				conversationKind: "direct",
				sources: [listItem, entryPicked, fileParagraph],
			}),
		).toBe("entry-detail");
	});

	test("classifies file-reading when paragraphs have picked=undefined", () => {
		expect(
			classifyReadingSourceContext({
				inPage: true,
				isMainBot: true,
				conversationKind: "direct",
				sources: [fileParagraph],
			}),
		).toBe("file-reading");
		expect(
			classifyReadingSourceContext({
				inPage: true,
				isMainBot: true,
				conversationKind: "direct",
				sources: [listItem, fileParagraph],
			}),
		).toBe("file-reading");
	});

	test("classifies task when task is present", () => {
		expect(
			classifyReadingSourceContext({
				inPage: true,
				task: "task-123",
				isMainBot: true,
				conversationKind: "direct",
				sources: [entryPicked],
			}),
		).toBe("task");
		expect(
			classifyReadingSourceContext({
				inPage: true,
				task: "new",
				isMainBot: true,
				sources: [fileParagraph],
			}),
		).toBe("task");
	});

	test("classifies settings when settings is true", () => {
		expect(
			classifyReadingSourceContext({
				inPage: true,
				settings: true,
				task: "task-123",
				isMainBot: true,
				conversationKind: "direct",
				sources: [entryPicked],
			}),
		).toBe("settings");
	});

	test("classifies share-confirm with highest priority", () => {
		expect(
			classifyReadingSourceContext({
				inPage: true,
				shareConfirm: true,
				settings: true,
				task: "task-123",
				conversationKind: "group",
				hasVisit: true,
				sources: [entryPicked],
			}),
		).toBe("share-confirm");
	});
});

describe("canAttachReadingSource", () => {
	test("allows only owner main Bot for page selections or explicit main-chat asks", () => {
		expect(canAttachReadingSource("entry-detail", { isMainBot: true })).toBe(true);
		expect(canAttachReadingSource("file-reading", { isMainBot: true })).toBe(true);
		expect(canAttachReadingSource("main-chat", { isMainBot: true, explicitAsk: true })).toBe(true);
		expect(canAttachReadingSource("main-chat", { isMainBot: true, explicitAsk: false })).toBe(false);

		expect(canAttachReadingSource("entry-detail", { isMainBot: false })).toBe(false);
		expect(canAttachReadingSource("file-reading", { isMainBot: false })).toBe(false);
		expect(canAttachReadingSource("main-chat", { isMainBot: false, explicitAsk: true })).toBe(false);

		expect(canAttachReadingSource("date-or-list", { isMainBot: true })).toBe(true);
		expect(canAttachReadingSource("date-or-list", { isMainBot: false })).toBe(false);
		for (const blocked of ["group-visitor", "task", "settings", "share-confirm"] as const) {
			expect(canAttachReadingSource(blocked, { isMainBot: true, explicitAsk: true })).toBe(false);
			expect(canAttachReadingSource(blocked, { isMainBot: false, explicitAsk: true })).toBe(false);
		}
	});
});

describe("ReadingSourceChip interactions", () => {
	const items = [
		{ id: "card-1", item: { label: "时间线", text: "看到的事", picked: false } },
		{ id: "card-2", item: { label: "时间线", text: "展开的事", picked: true } },
		{ id: "p-1", item: { label: "周报", text: "第一段" } },
	];
	const show = (ids: string[]) => act(() => getLatestObserver().emit(ids.map((id) => screen.getByTestId(id))));
	test.each(["timeline", "document"] as const)("requires an explicit choice for the %s viewer", (host) => {
		const onQuote = vi.fn(),
			onFocusDraft = vi.fn();
		render(<Harness items={items} host={host} onQuote={onQuote} chipProps={{ onFocusDraft }} />);
		expect(screen.queryByRole("button")).toBeNull();
		show(["card-1", "card-2", "p-1"]);
		const trigger = screen.getByRole("button", { name: "引用" });
		expect(trigger.closest(host === "timeline" ? "footer" : "header")).not.toBeNull();
		expect(trigger.classList.contains("composer-tool")).toBe(host === "timeline");
		fireEvent.click(trigger);
		expect(onQuote).not.toHaveBeenCalled();
		fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
		expect(trigger).toHaveFocus();
		expect(onQuote).not.toHaveBeenCalled();
		expect(onFocusDraft).not.toHaveBeenCalled();
		fireEvent.click(trigger);
		const timeline = host === "timeline";
		expect(screen.getAllByRole("menuitem")).toHaveLength(timeline ? 3 : 1);
		fireEvent.click(screen.getByRole("menuitem", { name: timeline ? /看到的事/ : /第一段/ }));
		expect(onQuote).toHaveBeenCalledExactlyOnceWith(
			timeline ? { label: "时间线", text: "看到的事" } : { label: "周报", text: "第一段" },
		);
		expect(onFocusDraft).toHaveBeenCalledTimes(1);
	});
	test("never falls back to the composer or selects the only visible event", () => {
		const onQuote = vi.fn();
		const { rerender } = render(<Harness items={items} host="missing" onQuote={onQuote} />);
		show(["card-1"]);
		expect(screen.queryByRole("button")).toBeNull();
		rerender(<Harness items={items} host="timeline" onQuote={onQuote} />);
		fireEvent.click(screen.getByRole("button", { name: "引用" }));
		expect(screen.getAllByRole("menuitem")).toHaveLength(1);
		expect(onQuote).not.toHaveBeenCalled();
	});
	test("hides inert and offscreen sources", () => {
		render(<Harness items={items} host="timeline" />);
		screen.getByTestId("card-1").setAttribute("inert", "");
		show(["card-1"]);
		expect(screen.queryByRole("button")).toBeNull();
		show(["card-2"]);
		expect(screen.getByRole("button")).toBeVisible();
		act(() => getLatestObserver().emit([screen.getByTestId("card-2")], false));
		expect(screen.queryByRole("button")).toBeNull();
	});
	test("disabled trigger cannot quote", () => {
		const onQuote = vi.fn();
		render(<Harness items={items} host="timeline" onQuote={onQuote} chipProps={{ disabled: true }} />);
		show(["card-1"]);
		expect(screen.getByRole("button")).toBeDisabled();
		expect(onQuote).not.toHaveBeenCalled();
	});
	test("hides chip in disallowed contexts and non-main-bot conversations", () => {
		const items = [{ id: "card-1", item: { label: "时间线", text: "敏感经历详情", picked: true } }];
		const disallowedCases: Array<Partial<ReadingSourceChipProps>> = [
			{ conversationKind: "group" },
			{ hasVisit: true },
			{ isMainBot: false },
			{ task: "item-1" },
			{ settings: true },
			{ shareConfirm: true },
			{ inPage: false },
		];
		for (const chipProps of disallowedCases) {
			const { unmount } = render(<Harness items={items} host="timeline" chipProps={chipProps} />);
			const observer = getLatestObserver();
			act(() => observer.emit([screen.getByTestId("card-1")], true));
			expect(screen.queryByRole("button")).not.toBeInTheDocument();
			unmount();
		}
	});
});
