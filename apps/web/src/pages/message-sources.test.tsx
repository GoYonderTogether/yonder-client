// @vitest-environment jsdom
import { fireEvent, render, waitFor } from "@testing-library/react";
import type { Run } from "@yonder/protocol";
import { createI18n, type Locale } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";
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
	expect(icon).not.toBeVisible();
	expect(link.querySelector(".lucide-link")).toBeVisible();
	fireEvent.error(icon);
	expect(link.querySelector("img")).toBeNull();
	expect(link.querySelector(".lucide-link")).toBeVisible();
	expect(screen.queryByText("搜索网页")).toBeNull();
	fireEvent.click(button);
	expect(screen.queryByRole("link")).toBeNull();
});

test("the chain stays until a favicon has pixels and returns when the site changes", () => {
	const web = (url: string) => view({ ...run, activity: [{ label: "", sources: [{ ...source, url }] }] });
	const screen = render(web(source.url));
	const button = screen.getByRole("button");
	const icon = screen.getByAltText("");
	expect(button.querySelector(".lucide-link")).toBeVisible();
	Object.defineProperty(icon, "naturalWidth", { value: 32 });
	fireEvent.load(icon);
	expect(icon).toBeVisible();
	expect(button.querySelector(".lucide-link")).toBeNull();

	screen.rerender(web("https://second.example.com/page"));
	expect(button.querySelector(".lucide-link")).toBeVisible();
	fireEvent.load(screen.getByAltText(""));
	expect(button.querySelector("img")).toBeNull();
	expect(button.querySelector(".lucide-link")).toBeVisible();
	screen.rerender(web(source.url));
	expect(screen.getByAltText("")).not.toBeVisible();
	screen.rerender(web("http://localhost/file"));
	expect(button.querySelector("img")).toBeNull();
	expect(button.querySelector(".lucide-link")).toBeVisible();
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

test("groups references from messages and explicit folders, keeping one row per unique source", () => {
	const first = { messageId: "m2", conversationId: "c1", factId: "f2", title: "收到" };
	const messages = new Map(["m2", "m3"].map((id) => [id, { conversationId: "c1", createdAt: "2026-01-01T12:00:00Z" }]));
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
	expect(button.title).toBe("消息 2 · 备忘录 1 · 照片 1 · 记忆 2");
	expect(button.querySelectorAll("img")).toHaveLength(2);
	expect(button.querySelector(".message-sources-sep")).toBeNull();
	expect(button.textContent).toContain("6");
	fireEvent.click(button);
	expect(screen.getAllByRole("listitem")).toHaveLength(6);
	const source = screen.getByRole("button", { name: /收到/ });
	for (const detail of [0, 1]) {
		const jump = vi.fn();
		window.addEventListener("yonder:message-jump", jump, { once: true });
		fireEvent.click(screen.getByText("收到"), { detail });
		expect(jump.mock.calls[0]?.[0].detail).toEqual({
			conversationId: "c1",
			messageId: "m2",
			keyboard: detail === 0,
			source,
		});
	}
});

test("a source in another conversation carries keyboard intent without its DOM button", async () => {
	const memorySources = [{ messageId: "m2", conversationId: "other", title: "收到" }];
	const router = createMemoryRouter([
		{ path: "*", element: view({ ...run, activity: [{ label: "", memorySources }] }) },
	]);
	const screen = render(<RouterProvider router={router} />);
	fireEvent.click(screen.getByRole("button", { name: "1 个来源" }));
	fireEvent.click(screen.getByText("收到"), { detail: 0 });
	await waitFor(() => expect(router.state.location.pathname).toBe("/messages/other"));
	expect(router.state.location.state).toEqual({ statusMessageId: "m2", keyboard: true });
});

test("never infers another conversation's source from its title or a colliding cached id", () => {
	const memorySources = [{ messageId: "m2", conversationId: "other", title: "微信 · 收到" }];
	const messages = new Map([["m2", { conversationId: "c1", createdAt: "2026-01-01T12:00:00Z" }]]);
	const screen = render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<MessageSources run={{ ...run, activity: [{ label: "", memorySources }] }} messages={messages} />
		</I18nextProvider>,
	);
	expect(screen.getByRole("button").title).toBe("消息 1");
	expect(screen.queryByAltText("")).toBeNull();
	expect(screen.getByRole("button").querySelector(".lucide-message-circle")).toBeVisible();
});

test("only the current Bot conversation gets its face, including in a mixed list of chat references", () => {
	const bot = { memberId: "b", kind: "bot", handle: "assistant", displayName: "助手", avatarUrl: null } as const;
	const first = { messageId: "m2", conversationId: run.conversationId, title: "本次对话" };
	const sources = (mixed: boolean) => {
		const memorySources = [
			first,
			{ path: "/sources/recordings/notes.md", title: "会议" },
			{ path: "/notes/project.md", title: "项目" },
			...(mixed
				? [
						{ messageId: "m3", conversationId: "other", title: "别的对话" },
						{ messageId: "m4", title: "不明" },
					]
				: []),
		];
		return (
			<MemoryRouter>
				<I18nextProvider i18n={createI18n("zh-CN")}>
					<MessageSources run={{ ...run, activity: [{ label: "", memorySources }] }} bot={bot} />
				</I18nextProvider>
			</MemoryRouter>
		);
	};
	const screen = render(sources(false));
	const button = screen.getByRole("button");
	expect(button.querySelector("[data-bot-eyes]")).toBeVisible();
	for (const icon of [".lucide-audio-lines", ".lucide-file-text"])
		expect(button.querySelector(icon)).toHaveAttribute("width", "12");
	fireEvent.click(button);
	const list = screen.getByRole("list");
	for (const icon of [".lucide-audio-lines", ".lucide-file-text"])
		expect(list.querySelector(icon)).toHaveAttribute("width", "16");
	screen.rerender(sources(true));
	expect(button.querySelector("[data-bot-face]")).toBeNull();
	expect(button.querySelector(".lucide-message-circle")).toBeVisible();
	expect(screen.getByText("本次对话").closest("li")?.querySelector("[data-bot-eyes]")).toBeVisible();
	expect(list.querySelectorAll(".lucide-message-circle")).toHaveLength(2);
});

test("same type groups into a single count chip and closes on Escape", () => {
	const screen = render(
		view({ ...run, activity: [{ label: "", sources: [source, { ...source, url: `${source.url}/b` }] }] }),
	);
	const button = screen.getByRole("button", { name: "2 个来源" });
	expect(button.textContent).toContain("出处");
	expect(button.textContent).toContain("2");
	expect(button.querySelectorAll("img")).toHaveLength(1);
	fireEvent.click(button);
	expect(screen.getByRole("list")).toBeTruthy();
	fireEvent.keyDown(window, { key: "Escape" });
	expect(screen.queryByRole("list")).toBeNull();
	expect(document.activeElement).toBe(button);
});

test("caps collapsed trigger to three source groups and shows overflow count", () => {
	const memorySources = [
		"/notes/a.md",
		"/sources/apple-notes/b.md",
		"/sources/photos/c.md",
		"/sources/calendar/d.md",
	].map((path) => ({ path, title: path }));
	const screen = render(view({ ...run, activity: [{ label: "", sources: [source], memorySources }] }));
	const button = screen.getByRole("button", { name: "5 个来源" });
	expect(button.querySelector(".message-sources-sep")).toBeNull();
	expect(button.textContent).toContain("5");
	const icons = button.querySelectorAll("img");
	expect(icons).toHaveLength(2);
	expect(icons[0]?.src).toBe("https://example.com/favicon.ico");
	expect(icons[1]?.src).toContain("apple-notes.png");
});

test("shows time buckets for local sources from createdAt, dated paths, and ULID messageIds sorted newest-first", () => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date(2026, 11, 22, 12, 0, 0));
	try {
		const memorySources = [
			{ title: "旧消息", factId: "f-old", messageId: "msg_01M81W0Y8HA5FN8W535R43XSE5", conversationId: "c1" },
			{ path: "/sources/recordings/2026-12/19-定位复盘.md", title: "定位复盘" },
			{ path: "/sources/recordings/2026-12/21-昨日复盘.md", title: "昨日复盘" },
			{ title: "今天的消息", factId: "f-today", messageId: "m-today", conversationId: "c1" },
		];
		const messages = new Map([
			["m-today", { conversationId: "c1", createdAt: new Date(2026, 11, 22, 9, 30, 0).toISOString() }],
		]);
		const screen = render(
			<MemoryRouter>
				<I18nextProvider i18n={createI18n("zh-CN")}>
					<MessageSources run={{ ...run, activity: [{ label: "", memorySources }] }} messages={messages} />
				</I18nextProvider>
			</MemoryRouter>,
		);
		fireEvent.click(screen.getByRole("button", { name: "4 个来源" }));
		const rows = screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
		expect(rows[0]).toContain("今天的消息");
		expect(rows[0]).toContain("今天");
		expect(rows[1]).toContain("昨日复盘");
		expect(rows[1]).toContain("昨天");
		expect(rows[2]).toContain("定位复盘");
		expect(rows[2]).toContain("3天前");
		expect(rows[3]).toContain("旧消息");
		expect(rows[3]).toContain("1个月前");
		expect(rows[3]).not.toContain("较旧");
	} finally {
		vi.useRealTimers();
	}
});
