// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { StorySource } from "./story-source.tsx";

afterEach(cleanup);

test.each([
	["www.apple.com", "Apple", "apple.ico"],
	["developer.apple.com", "Apple Developer", "apple.ico"],
	["github.com", "GitHub", "github.png"],
	["techcrunch.com", "TechCrunch", "techcrunch.webp"],
	["www.ifanr.com", "爱范儿", "ifanr.ico"],
	["zh.wikipedia.org", "Wikipedia", "wikipedia.ico"],
	["www.themealdb.com", "TheMealDB", "themealdb.ico"],
	["mp.weixin.qq.com", "mp.weixin.qq.com", "wechat.png"],
])("uses the local icon for %s without sending the article URL", (host, name, icon) => {
	const { container, getByText } = render(<StorySource url={`https://${host}/article?topic=test`} source={host} />);
	expect(getByText(name)).toBeVisible();
	const src = container.querySelector("img")?.getAttribute("src");
	expect(src).toContain(icon);
	expect(src).not.toContain("://");
});

test("Apple Newsroom keeps its own name alongside the Apple favicon", () => {
	const { container, getByText } = render(
		<StorySource url="https://www.apple.com/newsroom/2022/04/macros/" source="www.apple.com" />,
	);
	expect(getByText("Apple Newsroom")).toBeVisible();
	expect(container.querySelector("img")?.getAttribute("src")).toContain("apple.ico");
});

test("a lookalike hostname never gains the publisher's icon or name, and failure leaves the hostname readable", () => {
	const { container, getByText } = render(
		<StorySource url="https://github.com.example.org/article?topic=test" source="GitHub" />,
	);
	const icon = container.querySelector("img");
	expect(icon).toHaveAttribute("src", "https://github.com.example.org/favicon.ico");
	expect(icon).toHaveAttribute("referrerpolicy", "no-referrer");
	if (icon) fireEvent.error(icon);
	expect(container.querySelector("img")).toBeNull();
	expect(getByText("github.com.example.org")).toBeVisible();
});

test.each(["https://github.com@host.test/a", "https://127.0.0.1/a", "https://host.local/a"])(
	"does not request an icon for %s",
	(url) => {
		const { container } = render(<StorySource url={url} source="Site" />);
		expect(container.querySelector("img")).toBeNull();
	},
);
