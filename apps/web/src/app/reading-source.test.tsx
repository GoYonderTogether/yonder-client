// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { useState } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	canAttachReadingSource,
	classifyReadingSourceContext,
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
	chipProps,
	initialDraft = "",
	initialConversationId = "conv-main",
	initialPersonId = "person-1",
	onFocusDraft,
}: {
	items: Array<{ id: string; item: ReadingSourceItem }>;
	chipProps?: Partial<Omit<ReadingSourceChipProps, "draft" | "onDraft" | "conversationId" | "onFocusDraft">>;
	initialDraft?: string;
	initialConversationId?: string | undefined;
	initialPersonId?: string | undefined;
	onFocusDraft?: (() => void) | undefined;
}) {
	const [drafts, setDrafts] = useState<Record<string, string>>(() =>
		initialConversationId ? { [`${initialPersonId ?? ""}:${initialConversationId}`]: initialDraft } : {},
	);
	const conversationId = initialConversationId;
	const personId = chipProps?.personId ?? initialPersonId;
	const scope = conversationId ? `${personId ?? ""}:${conversationId}` : "";
	const draft = scope ? (drafts[scope] ?? "") : "";
	const setDraft = (next: string) => {
		if (!scope) return;
		setDrafts((prev) => ({ ...prev, [scope]: next }));
	};

	const [i18n] = useState(() => createI18n("zh-CN"));
	return (
		<I18nextProvider i18n={i18n}>
			<ReadingSourceProvider>
				{items.map(({ id, item }) => (
					<SourceNode key={id} id={id} item={item} />
				))}
				<output data-testid="draft">{draft}</output>
				<ReadingSourceChip
					draft={draft}
					onDraft={setDraft}
					conversationId={conversationId}
					personId={personId}
					conversationKind="direct"
					hasVisit={false}
					isMainBot
					inPage
					disabled={false}
					onFocusDraft={onFocusDraft}
					{...chipProps}
				/>
			</ReadingSourceProvider>
		</I18nextProvider>
	);
}

function SwitchableHarness() {
	const [conversationId, setConversationId] = useState("conv-a");
	const [personId, setPersonId] = useState("person-1");
	const [drafts, setDrafts] = useState<Record<string, string>>({
		"person-1:conv-a": "A的输入",
		"person-1:conv-b": "B的输入",
		"person-2:conv-a": "其他账号的输入",
	});
	const scope = `${personId}:${conversationId}`;
	const draft = drafts[scope] ?? "";
	const [i18n] = useState(() => createI18n("zh-CN"));
	return (
		<I18nextProvider i18n={i18n}>
			<ReadingSourceProvider>
				<SourceNode id="entry-a" item={{ label: "时间线", text: "会话A选中的经历", picked: true }} />
				<button type="button" onClick={() => setConversationId("conv-b")}>
					切换到B
				</button>
				<button type="button" onClick={() => setConversationId("conv-a")}>
					切回A
				</button>
				<button type="button" onClick={() => setPersonId("person-2")}>
					切换账号
				</button>
				<output data-testid="draft">{draft}</output>
				<ReadingSourceChip
					draft={draft}
					onDraft={(text) => setDrafts((prev) => ({ ...prev, [scope]: text }))}
					conversationId={conversationId}
					personId={personId}
					conversationKind="direct"
					hasVisit={false}
					isMainBot
					inPage
					disabled={false}
				/>
			</ReadingSourceProvider>
		</I18nextProvider>
	);
}

function EditableHarness() {
	const [draft, setDraft] = useState("原始问题");
	const [i18n] = useState(() => createI18n("zh-CN"));
	return (
		<I18nextProvider i18n={i18n}>
			<ReadingSourceProvider>
				<SourceNode id="entry-1" item={{ label: "时间线", text: "选中内容", picked: true }} />
				<button type="button" onClick={() => setDraft("用户手动改掉前缀")}>
					修改草稿
				</button>
				<ReadingSourceChip
					draft={draft}
					onDraft={setDraft}
					conversationId="conv-1"
					personId="person-1"
					conversationKind="direct"
					isMainBot
					inPage
					disabled={false}
				/>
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
	test("allows only owner main Bot for entry-detail, file-reading, or explicit main-chat ask", () => {
		expect(canAttachReadingSource("entry-detail", { isMainBot: true })).toBe(true);
		expect(canAttachReadingSource("file-reading", { isMainBot: true })).toBe(true);
		expect(canAttachReadingSource("main-chat", { isMainBot: true, explicitAsk: true })).toBe(true);
		expect(canAttachReadingSource("main-chat", { isMainBot: true, explicitAsk: false })).toBe(false);

		expect(canAttachReadingSource("entry-detail", { isMainBot: false })).toBe(false);
		expect(canAttachReadingSource("file-reading", { isMainBot: false })).toBe(false);
		expect(canAttachReadingSource("main-chat", { isMainBot: false, explicitAsk: true })).toBe(false);

		for (const blocked of ["group-visitor", "date-or-list", "task", "settings", "share-confirm"] as const) {
			expect(canAttachReadingSource(blocked, { isMainBot: true, explicitAsk: true })).toBe(false);
			expect(canAttachReadingSource(blocked, { isMainBot: false, explicitAsk: true })).toBe(false);
		}
	});
});

describe("ReadingSourceChip interactions", () => {
	test("does not render or attach for a unique visible scrolled item (picked=false)", () => {
		render(
			<Harness
				items={[{ id: "card-1", item: { label: "时间线", text: "唯一可见但未选中", picked: false } }]}
				initialDraft="我自己的草稿"
			/>,
		);
		const observer = getLatestObserver();
		act(() => observer.emit([screen.getByTestId("card-1")], true));
		expect(screen.queryByRole("button")).not.toBeInTheDocument();
		expect(screen.getByTestId("draft")).toHaveTextContent("我自己的草稿");
	});

	test("does not auto-select a unique visible file paragraph; requires explicit menu choice", () => {
		const focusDraft = vi.fn();
		render(
			<Harness
				items={[{ id: "p-1", item: { label: "周报笔记", text: "唯一可见的文件段落" } }]}
				initialDraft="帮我润色"
				onFocusDraft={focusDraft}
			/>,
		);
		const observer = getLatestObserver();
		act(() => observer.emit([screen.getByTestId("p-1")], true));

		const trigger = screen.getByRole("button", { name: "引用" });
		expect(trigger).toHaveAttribute("aria-haspopup", "menu");
		expect(trigger).toHaveAttribute("aria-expanded", "false");
		expect(screen.getByTestId("draft")).toHaveTextContent("帮我润色");

		fireEvent.click(trigger);
		fireEvent.click(screen.getByRole("menuitem", { name: /唯一可见的文件段落/ }));

		expect(screen.getByTestId("draft").textContent).toBe("【周报笔记】唯一可见的文件段落\n帮我润色");
		expect(focusDraft).toHaveBeenCalledTimes(1);

		const cancelChip = screen.getByRole("button", { name: "取消引用" });
		expect(cancelChip).toHaveTextContent("周报笔记");
		expect(cancelChip).not.toHaveTextContent("唯一可见的文件段落");
		expect(cancelChip).toHaveAttribute("aria-pressed", "true");
	});

	test("file reading menu includes only undefined-picked paragraphs and excludes scrolled items", () => {
		render(
			<Harness
				items={[
					{ id: "card-1", item: { label: "时间线", text: "滚动经过的卡片", picked: false } },
					{ id: "p-1", item: { label: "方案文档", text: "第一段目标" } },
					{ id: "p-2", item: { label: "方案文档", text: "第二段风险" } },
				]}
			/>,
		);
		const observer = getLatestObserver();
		act(() =>
			observer.emit([screen.getByTestId("card-1"), screen.getByTestId("p-1"), screen.getByTestId("p-2")], true),
		);

		fireEvent.click(screen.getByRole("button", { name: "引用" }));
		expect(screen.getByRole("menuitem", { name: /第一段目标/ })).toBeInTheDocument();
		expect(screen.getByRole("menuitem", { name: /第二段风险/ })).toBeInTheDocument();
		expect(screen.queryByRole("menuitem", { name: /滚动经过的卡片/ })).not.toBeInTheDocument();
	});

	test("attaching an explicitly picked entry shows concise label only and cancel removes exact prefix", () => {
		const focusDraft = vi.fn();
		render(
			<Harness
				items={[{ id: "card-1", item: { label: "时间线", text: "和产品团队评审了需求", picked: true } }]}
				initialDraft={"  保留前导空格\n第二行输入"}
				onFocusDraft={focusDraft}
			/>,
		);
		const observer = getLatestObserver();
		act(() => observer.emit([screen.getByTestId("card-1")], true));

		fireEvent.click(screen.getByRole("button", { name: "引用" }));
		expect(screen.getByTestId("draft").textContent).toBe("【时间线】和产品团队评审了需求\n  保留前导空格\n第二行输入");

		const cancelChip = screen.getByRole("button", { name: "取消引用" });
		expect(cancelChip).toHaveTextContent("时间线");
		expect(cancelChip).not.toHaveTextContent("和产品团队评审了需求");
		expect(cancelChip).toHaveAttribute("title", "时间线");

		fireEvent.click(cancelChip);
		expect(screen.getByTestId("draft").textContent).toBe("  保留前导空格\n第二行输入");
		expect(focusDraft).toHaveBeenCalledTimes(2);
	});

	test("keeps cancel chip after returning to main-chat or collapsing to date-or-list, then hides after cancel", () => {
		const { rerender } = render(
			<Harness items={[{ id: "card-1", item: { label: "时间线", text: "已展开经历", picked: true } }]} />,
		);
		const observer = getLatestObserver();
		act(() => observer.emit([screen.getByTestId("card-1")], true));
		fireEvent.click(screen.getByRole("button", { name: "引用" }));

		rerender(
			<Harness
				items={[{ id: "card-1", item: { label: "时间线", text: "已展开经历", picked: false } }]}
				chipProps={{ inPage: false }}
			/>,
		);
		act(() => observer.emit([screen.getByTestId("card-1")], true));
		const cancelInMain = screen.getByRole("button", { name: "取消引用" });
		expect(cancelInMain).toHaveTextContent("时间线");

		rerender(<Harness items={[{ id: "card-1", item: { label: "时间线", text: "已展开经历", picked: false } }]} />);
		act(() => observer.emit([screen.getByTestId("card-1")], true));
		const cancelInList = screen.getByRole("button", { name: "取消引用" });
		expect(cancelInList).toHaveTextContent("时间线");

		fireEvent.click(cancelInList);
		expect(screen.queryByRole("button")).not.toBeInTheDocument();
	});

	test("hides chip in disallowed contexts and non-main-bot conversations", () => {
		const items = [{ id: "card-1", item: { label: "时间线", text: "敏感经历详情", picked: true } }];
		const disallowedCases: Array<
			Partial<Omit<ReadingSourceChipProps, "draft" | "onDraft" | "conversationId" | "onFocusDraft">>
		> = [
			{ conversationKind: "group" },
			{ hasVisit: true },
			{ isMainBot: false },
			{ task: "item-1" },
			{ settings: true },
			{ shareConfirm: true },
			{ inPage: false },
		];
		for (const chipProps of disallowedCases) {
			const { unmount } = render(<Harness items={items} chipProps={chipProps} />);
			const observer = getLatestObserver();
			act(() => observer.emit([screen.getByTestId("card-1")], true));
			expect(screen.queryByRole("button")).not.toBeInTheDocument();
			unmount();
		}
	});

	test("does not leak attachment or draft across conversation or account switches", () => {
		render(<SwitchableHarness />);
		const observer = getLatestObserver();
		act(() => observer.emit([screen.getByTestId("entry-a")], true));

		fireEvent.click(screen.getByRole("button", { name: "引用" }));
		expect(screen.getByTestId("draft").textContent).toBe("【时间线】会话A选中的经历\nA的输入");

		fireEvent.click(screen.getByRole("button", { name: "切换到B" }));
		expect(screen.getByTestId("draft").textContent).toBe("B的输入");
		expect(screen.queryByRole("button", { name: "取消引用" })).not.toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "切回A" }));
		expect(screen.getByTestId("draft").textContent).toBe("【时间线】会话A选中的经历\nA的输入");
		expect(screen.getByRole("button", { name: "取消引用" })).toHaveTextContent("时间线");

		fireEvent.click(screen.getByRole("button", { name: "切换账号" }));
		expect(screen.getByTestId("draft").textContent).toBe("其他账号的输入");
		expect(screen.queryByRole("button", { name: "取消引用" })).not.toBeInTheDocument();
	});

	test("clears active chip when draft no longer starts with prefix", () => {
		render(<EditableHarness />);
		const observer = getLatestObserver();
		act(() => observer.emit([screen.getByTestId("entry-1")], true));
		fireEvent.click(screen.getByRole("button", { name: "引用" }));
		expect(screen.getByRole("button", { name: "取消引用" })).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "修改草稿" }));
		expect(screen.queryByRole("button", { name: "取消引用" })).not.toBeInTheDocument();
	});

	test("respects disabled state", () => {
		render(
			<Harness
				items={[{ id: "entry-2", item: { label: "时间线", text: "禁用测试", picked: true } }]}
				chipProps={{ disabled: true }}
			/>,
		);
		const disabledObserver = getLatestObserver();
		act(() => disabledObserver.emit([screen.getByTestId("entry-2")], true));
		expect(screen.getByRole("button", { name: "引用" })).toBeDisabled();
	});
});
