// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import type { Run } from "@yonder/protocol";
import { createI18n, type Locale } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { expect, test, vi } from "vitest";
import { MessageSources } from "./message-sources.tsx";

const run: Run = { id: "r1", conversationId: "c1", messageId: "m1", userMessageId: "u1", status: "running" };
const source = { title: "Page title", site: "Site", url: "https://example.com/page" };
const view = (value?: Run, locale: Locale = "zh-CN") => (
	<I18nextProvider i18n={createI18n(locale)}>
		<MessageSources run={value} />
	</I18nextProvider>
);

test("no tool labels, progress, or empty controls remain without sources", () => {
	const screen = render(view());
	expect(screen.container.innerHTML).toBe("");
	screen.rerender(view({ ...run, activity: [{ label: "查看了记忆" }, { label: "工具调用失败" }] }));
	expect(screen.container.innerHTML).toBe("");
});

test("the collapsed count reflects distinct source entries and expands into links", () => {
	const screen = render(view({ ...run, activity: [{ label: "搜索网页", sources: [source, source] }] }));
	expect(screen.queryByRole("link")).toBeNull();
	expect(screen.getByAltText("").getAttribute("src")).toBe("https://example.com/favicon.ico");
	const button = screen.getByRole("button", { name: "1 个来源" });
	expect(button.getAttribute("aria-expanded")).toBe("false");
	fireEvent.click(button);
	expect(button.getAttribute("aria-expanded")).toBe("true");
	const list = screen.getByRole("list", { name: "1 个来源" });
	expect(list.id).toBe(button.getAttribute("aria-controls"));
	expect(list.tabIndex).toBe(0);
	expect(screen.getAllByRole("link")).toHaveLength(1);
	const link = screen.getByRole("link", { name: "Page title" });
	expect(link.getAttribute("href")).toBe(source.url);
	expect(link.getAttribute("rel")).toBe("noopener noreferrer");
	const icon = link.querySelector("img") as HTMLImageElement;
	expect(icon.getAttribute("src")).toBe("https://example.com/favicon.ico");
	expect(icon.getAttribute("referrerpolicy")).toBe("no-referrer");
	expect(icon.getAttribute("loading")).toBe("lazy");
	fireEvent.error(icon);
	expect(link.querySelector("img")).toBeNull();
	expect(link.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
	expect(screen.queryByText("搜索网页")).toBeNull();
	fireEvent.click(button);
	expect(screen.queryByRole("link")).toBeNull();
});

test("subscribed updates keep same-run sources and reset disclosure for another run", () => {
	const value = { ...run, activity: [{ label: "Search", sources: [source] }] };
	const screen = render(view(value, "en"));
	fireEvent.click(screen.getByRole("button", { name: "1 source" }));
	screen.rerender(
		view(
			{
				...value,
				activity: [
					...value.activity,
					{ label: "Search", sources: [{ title: "", url: "https://second.example.com/next" }] },
				],
			},
			"en",
		),
	);
	expect(screen.getByRole("button", { name: "2 sources" }).getAttribute("aria-expanded")).toBe("true");
	expect(screen.getAllByRole("link")).toHaveLength(2);
	expect(screen.getByRole("link", { name: "second.example.com" }).getAttribute("href")).toBe(
		"https://second.example.com/next",
	);
	screen.rerender(view({ ...value, id: "r2" }, "en"));
	expect(screen.queryByRole("link")).toBeNull();
});

test("groups references from loaded channels and explicit folders, keeping one row per unique source", () => {
	const first = { messageId: "m2", conversationId: "c1", factId: "f2", title: "收到" };
	const messages = new Map(
		["m2", "m3"].map((id) => [
			id,
			{ conversationId: "c1", createdAt: "2026-01-01T12:00:00Z", channelSource: "wechat" as const },
		]),
	);
	const memorySources = [
		first,
		first,
		{ ...first, messageId: "m3", factId: "f3", title: "确认" },
		{ path: "/sources/apple-notes/x.md", title: "日程" },
		{ path: "/sources/photos/p.md", title: "照片原文" },
		{ path: "/notes/m.md", title: "微信 · 普通文件" },
		{ path: "/notes/q.md", title: "普通笔记" },
	];
	const screen = render(
		<MemoryRouter>
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<MessageSources run={{ ...run, activity: [{ label: "", memorySources }] }} messages={messages} />
			</I18nextProvider>
		</MemoryRouter>,
	);
	const button = screen.getByRole("button", { name: "6 个来源" });
	expect(button.title).toBe("微信 2 · 备忘录 1 · 照片 1 · 记忆 2");
	expect(button.querySelectorAll("img")).toHaveLength(3);
	expect(screen.getByText("+3")).toBeTruthy();
	fireEvent.click(button);
	expect(screen.getAllByRole("listitem")).toHaveLength(6);
	const jump = vi.fn();
	window.addEventListener("yonder:message-jump", jump, { once: true });
	fireEvent.click(screen.getByText("收到"));
	expect(jump.mock.calls[0]?.[0].detail).toEqual({ conversationId: "c1", messageId: "m2" });
});

test("never infers another conversation's channel from its title or a colliding cached id", () => {
	const memorySources = [{ messageId: "m2", conversationId: "other", title: "微信 · 收到" }];
	const messages = new Map([
		["m2", { conversationId: "c1", createdAt: "2026-01-01T12:00:00Z", channelSource: "wechat" as const }],
	]);
	const screen = render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<MessageSources run={{ ...run, activity: [{ label: "", memorySources }] }} messages={messages} />
		</I18nextProvider>,
	);
	expect(screen.getByRole("button").title).toBe("消息 1");
	expect(screen.queryByAltText("")).toBeNull();
});

test("same site uses one slot, counts other citations, and closes on outside press or Escape", () => {
	const screen = render(
		view({ ...run, activity: [{ label: "", sources: [source, { ...source, url: `${source.url}/b` }] }] }),
	);
	const button = screen.getByRole("button");
	expect(button.textContent).toBe("+1");
	expect(button.querySelectorAll("img")).toHaveLength(1);
	fireEvent.click(button);
	fireEvent.pointerDown(document.body);
	expect(screen.queryByRole("list")).toBeNull();
	fireEvent.click(button);
	fireEvent.keyDown(window, { key: "Escape" });
	expect(screen.queryByRole("list")).toBeNull();
	expect(document.activeElement).toBe(button);
});

test("explicit app icons and a website take priority over generic files", () => {
	const memorySources = [
		"/notes/a.md",
		"/sources/apple-notes/b.md",
		"/sources/photos/c.md",
		"/sources/calendar/d.md",
	].map((path) => ({ path, title: path }));
	const screen = render(view({ ...run, activity: [{ label: "", sources: [source], memorySources }] }));
	const button = screen.getByRole("button");
	expect(button.textContent).toBe("+2");
	const icons = button.querySelectorAll("img");
	expect(icons).toHaveLength(3);
	expect(icons[0]?.src).toContain("apple-notes.png");
	expect(icons[1]?.src).toContain("apple-photos.png");
	expect(icons[2]?.src).toBe("https://example.com/favicon.ico");
});

vi.mock("@yonder/ui-data", async (load) => ({
	...(await load<typeof import("@yonder/ui-data")>()),
	useMemoryFile: (path: string) => ({ data: { content: `笔记原文 ${path}` } }),
	useMessages: (conversationId: string) => ({
		data: {
			pages: [
				{
					items: [
						{ id: "m2", conversationId: "unrelated", body: "无关内容" },
						{ id: "m2", conversationId, type: "text", body: "原消息", attachments: [] },
					],
				},
			],
		},
	}),
}));

test.each([
	[{ title: "以前的聊天", messageId: "m2", conversationId: "other" }, "原消息"],
	[{ title: "笔记", path: "/abc.md" }, "笔记原文 /abc.md"],
] as const)("standalone references read the selected original without opening the workspace", (source, body) => {
	const screen = render(
		<MemoryRouter>
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<MessageSources
					run={{
						...run,
						activity: [
							{ label: "", memorySources: [source], sources: [{ title: "任务", url: "https://yonderbot.net/tasks" }] },
						],
					}}
					here={run.conversationId}
				/>
			</I18nextProvider>
		</MemoryRouter>,
	);
	fireEvent.click(screen.getByRole("button", { name: "1 个来源" }));
	fireEvent.click(screen.getByText(source.title));
	expect(screen.getByText(body)).toBeTruthy();
	expect(screen.queryByText("无关内容")).toBeNull();
});
