// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import type { Run } from "@yonder/protocol";
import { createI18n, type Locale } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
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
	expect(screen.queryByAltText("")).toBeNull();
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
	const icon = screen.getByAltText("");
	expect(icon.getAttribute("src")).toBe("https://example.com/favicon.ico");
	expect(icon.getAttribute("referrerpolicy")).toBe("no-referrer");
	expect(icon.getAttribute("loading")).toBe("lazy");
	fireEvent.error(icon);
	expect(screen.queryByAltText("")).toBeNull();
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
