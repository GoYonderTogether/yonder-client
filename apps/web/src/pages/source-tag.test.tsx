// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { MemorySource } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { copyText } from "../lib/clipboard.ts";
import { EntryDrawer } from "./memory/memory-drawer.tsx";
import { entry } from "./memory/memory-timeline-fixture.ts";
import { WeChatMessageTag } from "./memory/memory-wechat-message.tsx";
import { TimelineInline } from "./memory/timeline/timeline-inline.tsx";
import { SourceTag } from "./source-tag.tsx";

vi.mock("../lib/clipboard.ts", () => ({ copyText: vi.fn() }));

beforeAll(() => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
			unobserve() {}
		},
	);
});
afterAll(() => vi.unstubAllGlobals());

function entryActions() {
	return {
		open: null,
		flash: null,
		onToggle: vi.fn(),
		onLink: vi.fn(),
		onSource: vi.fn(),
		onPreview: vi.fn(),
		onDelete: vi.fn(),
		deleting: null,
		deleteError: null,
	};
}

const thread = "12345678-1234-1234-1234-1234567890ab";
test.each([
	["codex", "Codex", `codex://threads/${thread}`],
	["chatgpt", "ChatGPT", `https://chatgpt.com/c/${thread}`],
	["claude", "Claude", `https://claude.ai/chat/${thread}`],
] as const)("the %s tag identifies the thread and preserves its exact destination", (origin, app, href) => {
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<SourceTag origin={origin} label="Draft" href={href} />
		</I18nextProvider>,
	);
	const link = screen.getByRole("link", { name: `${app} · Draft` });
	expect(link).toHaveAttribute("data-source-tag", origin);
	expect(link).toHaveAttribute("href", href);
	expect(link).toHaveAttribute("rel", "noreferrer noopener");
	expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
	if (origin === "codex") expect(link).not.toHaveAttribute("target");
	else expect(link).toHaveAttribute("target", "_blank");
	expect(screen.getByRole("img", { name: app })).toHaveAttribute("src", expect.stringContaining(`${origin}.png`));
	expect(link).not.toHaveTextContent(thread);
});

test("evidence without a matching destination is readable but has no action", () => {
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<SourceTag origin="antigravity" label="修改首页" />
			<SourceTag origin="claude" label="Claude" href={`https://chatgpt.com/c/${thread}`} />
			<SourceTag origin="codex" label="" href="codex://threads/unknown" />
			<SourceTag origin="qq" label="周末" />
			<SourceTag origin="qq-mail" label="邀请" />
		</I18nextProvider>,
	);
	expect(screen.getByRole("img", { name: "Antigravity" })).toHaveAttribute(
		"src",
		expect.stringContaining("antigravity.png"),
	);
	expect(screen.getByText("Antigravity · 修改首页")).toBeVisible();
	expect(screen.getByText("Claude")).toBeVisible();
	expect(screen.getByText("Codex")).toBeVisible();
	expect(screen.getByText("QQ · 周末")).toBeVisible();
	expect(screen.getByText("QQ 邮箱 · 邀请")).toBeVisible();
	expect(screen.queryByRole("link")).toBeNull();
	expect(screen.queryByRole("button")).toBeNull();
});

test("a Yonder conversation about another app identifies the original time and opens that message", () => {
	const target = { type: "conversation" as const, conversationId: "review", messageId: "turn-1" };
	const source = {
		kind: "chat" as const,
		title: "微信",
		count: 1,
		target,
		messageAt: new Date(2026, 10, 16, 14, 32).toISOString(),
		messageExcerpt: "Private text",
	};
	const item = entry("note", "note", "Discussed an app", { sources: [source] });
	const actions = entryActions();
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<TimelineInline entry={item} actions={actions} />
		</I18nextProvider>,
	);
	const tag = screen.getByRole("button", { name: "Yonder · 微信 · 14:32" });
	expect(tag).toHaveAttribute("data-source-tag", "yonder");
	expect(screen.queryByText(source.messageExcerpt)).toBeNull();
	expect(screen.queryByRole("img", { name: "微信" })).toBeNull();
	fireEvent.click(tag);
	expect(actions.onSource).toHaveBeenCalledWith(target, undefined, source.title);
});

const imported = {
	kind: "source" as const,
	origin: "codex" as const,
	title: "Codex",
	reference: { threadId: thread, messageId: "turn_2" },
	count: 1,
	target: null,
	messageAt: new Date(2026, 10, 16, 14, 32, 27).toISOString(),
	messageExcerpt: "Keep the <link> as text.",
};

test("the local Codex dialog shows one original line before offering a verified thread link", async () => {
	const item = entry("ai", "note", "Draft", { sources: [imported] });
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<TimelineInline entry={item} actions={entryActions()} />
		</I18nextProvider>,
	);
	expect(screen.queryByRole("link")).toBeNull();
	expect(screen.queryByText(imported.messageExcerpt)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Codex · 14:32" }));
	const dialog = within(screen.getByRole("dialog", { name: "Codex" }));
	expect(dialog.getByText(imported.messageExcerpt)).toBeVisible();
	expect(dialog.getByText(/2:32:27/)).toBeVisible();
	expect(dialog.getByRole("link")).toHaveAttribute("href", `codex://threads/${thread}`);
	expect(document.body).not.toHaveTextContent("turn_2");
	vi.mocked(copyText).mockResolvedValueOnce(true);
	fireEvent.click(dialog.getByRole("button", { name: "Copy message ID" }));
	expect(copyText).toHaveBeenCalledWith("turn_2", { fallback: true });
	expect(await dialog.findByText("Copied")).toBeVisible();
	fireEvent.keyDown(window, { key: "Escape" });
	expect(screen.queryByRole("dialog")).toBeNull();
});

test.each([
	["antigravity", "Antigravity", thread],
	["chatgpt", "ChatGPT", thread],
	["claude", "Claude", thread],
	["codex", "Codex", "local-thread"],
] as const)(
	"the detail keeps %s identifiers local and reports a clipboard failure",
	async (origin, title, threadId) => {
		const source = { ...imported, origin, title, reference: { threadId, messageId: "source-42" } };
		const item = entry("detail", "note", "Draft", { sources: [source] });
		render(
			<I18nextProvider i18n={createI18n("en")}>
				<EntryDrawer entry={item} actions={entryActions()} />
			</I18nextProvider>,
		);
		fireEvent.click(screen.getByRole("button", { name: `${title} · 14:32` }));
		const dialog = within(screen.getByRole("dialog", { name: title }));
		expect(dialog.getByText(source.messageExcerpt)).toBeVisible();
		expect(dialog.queryByRole("link")).toBeNull();
		vi.mocked(copyText).mockResolvedValueOnce(false);
		fireEvent.click(dialog.getByRole("button", { name: "Copy message ID" }));
		expect(copyText).toHaveBeenCalledWith("source-42", { fallback: true });
		expect(await dialog.findByRole("alert")).toHaveTextContent("Could not copy");
		expect(dialog.queryByText("Copied")).toBeNull();
	},
);

test("malformed identifiers and invalid dates never create a preview or deep link", () => {
	const item = entry("bad", "note", "Draft", {
		sources: [
			{ ...imported, reference: { threadId: thread, messageId: "invalid/path" } },
			{ ...imported, origin: "claude", title: "Claude", messageAt: "not a date" },
		],
	});
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<TimelineInline entry={item} actions={entryActions()} />
		</I18nextProvider>,
	);
	expect(screen.getByText("Codex")).toBeVisible();
	expect(screen.getByText("Claude")).toBeVisible();
	expect(screen.queryByRole("button")).toBeNull();
	expect(screen.queryByRole("link")).toBeNull();
});

test("tasks without navigation keep their name unless the card already supplies it", () => {
	const source = { kind: "task" as const, title: "检查回执", target: null, count: 1 };
	const actions = entryActions();
	const card = (title: string) => (
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<TimelineInline entry={entry("task", "note", title, { sources: [source] })} actions={actions} />
		</I18nextProvider>
	);
	const view = render(card("整理通知"));
	const tag = screen.getByText("任务 · 检查回执").closest("[data-source-tag=task]");
	expect(tag).toBeVisible();
	expect(tag?.querySelector("svg")).not.toBeNull();
	expect(screen.queryByRole("button")).toBeNull();
	expect(screen.queryByRole("link")).toBeNull();
	fireEvent.click(screen.getByText("任务 · 检查回执"));
	expect(actions.onSource).not.toHaveBeenCalled();
	view.rerender(card(source.title));
	expect(screen.getByText("任务")).toBeVisible();
	expect(screen.queryByText(/检查回执/)).toBeNull();
});

function wechat(index: number, direction: NonNullable<MemorySource["messageDirection"]>, thread = "a") {
	return {
		kind: "source",
		origin: "wechat",
		title: "微信",
		count: 1,
		target: null,
		reference: { threadId: `wx_${thread.repeat(24)}`, messageId: `mev_${String(index).padStart(26, "0")}` },
		messageDirection: direction,
		messageAt: new Date(2026, 10, 16, 14, 32, index).toISOString(),
		messageExcerpt: `消息 ${index} <a>原文</a>`,
	} as const;
}

test("WeChat citations open only the cited conversation, in local time, focused on the selected original", () => {
	Element.prototype.scrollIntoView = vi.fn();
	const selected = wechat(2, "outgoing");
	const other = wechat(4, "incoming", "b");
	const sources = [wechat(3, "unknown"), selected, other, wechat(1, "incoming")];
	const item = entry("wechat", "note", "见面", { sources });
	const actions = entryActions();
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<EntryDrawer entry={item} actions={actions} />
		</I18nextProvider>,
	);
	expect(screen.getAllByRole("button", { name: /微信/ })).toHaveLength(4);
	expect(screen.queryByText(selected.messageExcerpt)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "微信 · 你 · 11/16 14:32" }));
	const dialog = within(screen.getByRole("dialog", { name: "微信 · 引用的消息" }));
	const [incoming, outgoing, unknown] = dialog.getAllByRole("listitem");
	expect(incoming).toHaveTextContent("对方");
	expect(incoming).toHaveTextContent("消息 1");
	expect(outgoing).toHaveAttribute("aria-current", "true");
	expect(outgoing).toHaveTextContent("你");
	expect(outgoing).toHaveTextContent("2026年11月16日 14:32:02");
	expect(outgoing).toHaveTextContent(selected.messageExcerpt);
	expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(outgoing);
	expect(unknown).toHaveTextContent("发送者未知");
	expect(dialog.queryByText(other.messageExcerpt)).toBeNull();
	expect(dialog.queryByRole("link")).toBeNull();
	expect(document.body.innerHTML).not.toContain(selected.reference.messageId);
	expect(document.body.innerHTML).not.toContain(selected.reference.threadId);
	expect(actions.onSource).not.toHaveBeenCalled();
	fireEvent.keyDown(window, { key: "Escape" });
	fireEvent.click(screen.getByRole("button", { name: "微信 · 对方 · 11/16 14:32:04" }));
	expect(screen.getByRole("dialog")).toHaveTextContent(other.messageExcerpt);
	expect(screen.getByRole("dialog")).not.toHaveTextContent(selected.messageExcerpt);
});

test("only colliding WeChat labels add seconds, comparing local times across source offsets", () => {
	Element.prototype.scrollIntoView = vi.fn();
	const first = wechat(1, "outgoing");
	const later = wechat(15, "outgoing");
	const offset = new Date(Date.parse(later.messageAt) + 8 * 3600000).toISOString().replace("Z", "+08:00");
	const sources = [{ ...later, messageAt: offset }, first, wechat(3, "incoming")];
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<EntryDrawer entry={entry("wechat", "note", "见面", { sources })} actions={entryActions()} />
		</I18nextProvider>,
	);
	expect(screen.getByRole("button", { name: "微信 · 对方 · 11/16 14:32" })).toBeVisible();
	for (const [message, seconds] of [
		[first, "01"],
		[later, "15"],
	] as const) {
		const button = screen.getByRole("button", { name: `微信 · 你 · 11/16 14:32:${seconds}` });
		expect(button).toHaveTextContent(`14:32:${seconds}`);
		expect(button.outerHTML).not.toMatch(/消息|mev_|wx_/);
		fireEvent.click(button);
		expect(screen.getByRole("dialog").querySelector('[aria-current="true"]')).toHaveTextContent(message.messageExcerpt);
		fireEvent.keyDown(window, { key: "Escape" });
	}
});

test("distinct WeChat messages within a second get short ordinals and retain the selected original", () => {
	Element.prototype.scrollIntoView = vi.fn();
	const first = wechat(11, "incoming");
	const second = { ...wechat(12, "incoming"), messageAt: first.messageAt };
	const sources = [first, second, wechat(20, "incoming")];
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<EntryDrawer entry={entry("wechat", "note", "Plan", { sources })} actions={entryActions()} />
		</I18nextProvider>,
	);
	expect(screen.getByRole("button", { name: /WeChat · Other party · .*14:32:11 #1$/ })).toBeVisible();
	expect(screen.getByRole("button", { name: /WeChat · Other party · .*14:32:20$/ })).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: /WeChat · Other party · .*14:32:11 #2$/ }));
	expect(screen.getByRole("dialog").querySelector('[aria-current="true"]')).toHaveTextContent(second.messageExcerpt);
});

test("duplicates keep a compact label and a single selected line, missing seconds are not invented", () => {
	const message = wechat(5, "incoming");
	const minute = { ...message, messageAt: message.messageAt.replace(/:\d\d\.\d{3}Z$/, "Z") };
	const i18n = createI18n("zh-CN");
	const tag = (source: MemorySource, sources: MemorySource[]) => (
		<I18nextProvider i18n={i18n}>
			<WeChatMessageTag source={source} sources={sources} />
		</I18nextProvider>
	);
	const view = render(tag(message, [message, { ...message }]));
	fireEvent.click(screen.getByRole("button", { name: "微信 · 对方 · 11/16 14:32" }));
	expect(within(screen.getByRole("dialog")).getAllByRole("listitem")).toHaveLength(1);
	fireEvent.keyDown(window, { key: "Escape" });
	const other = { ...wechat(9, "incoming", "b"), messageAt: minute.messageAt };
	view.rerender(tag(other, [minute, { ...minute }, other]));
	expect(screen.getByRole("button", { name: "微信 · 对方 · 11/16 14:32 #2" })).toBeVisible();
});

test("the WeChat shortcut opens locally, incomplete sources never create an action or supply context", () => {
	const message = wechat(1, "incoming");
	const broken = [
		{ ...wechat(2, "incoming"), messageAt: "not a date" },
		{ ...wechat(3, "outgoing"), messageExcerpt: "  " },
		{ ...wechat(4, "unknown"), reference: { ...message.reference, threadId: "invalid" } },
		{ ...wechat(5, "incoming"), reference: { ...message.reference, messageId: "invalid" } },
		{ ...wechat(6, "outgoing"), target: { type: "conversation", conversationId: "wrong", messageId: null } },
		{ kind: "source", origin: "wechat", title: "微信", target: null, count: 1 },
	] satisfies MemorySource[];
	const actions = entryActions();
	const item = entry("wechat", "note", "见面", { sources: [message, ...broken] });
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<TimelineInline entry={item} actions={actions} />
			<EntryDrawer entry={{ ...item, sources: broken }} actions={actions} />
		</I18nextProvider>,
	);
	fireEvent.click(screen.getByRole("button", { name: /微信/ }));
	const dialog = within(screen.getByRole("dialog"));
	expect(dialog.getAllByRole("listitem")).toHaveLength(1);
	expect(dialog.getByText(message.messageExcerpt)).toBeVisible();
	expect(actions.onSource).not.toHaveBeenCalled();
});
