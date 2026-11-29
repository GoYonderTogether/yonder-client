// @vitest-environment jsdom
import type { Run } from "@yonder/protocol";
import { act, type ComponentProps, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { MessageSources } from "./message-sources";

const clipboard = vi.hoisted(() => vi.fn());
vi.mock("@tarojs/taro", () => ({ default: { getStorageSync: () => "zh-CN", setClipboardData: clipboard } }));
vi.mock("@tarojs/components", () => ({
	Button: ({ ariaLabel, ...props }: ComponentProps<"button"> & { ariaLabel?: string }) =>
		createElement("button", { ...props, type: "button", "aria-label": ariaLabel }),
	Image: ({
		className,
		src,
		lazyLoad,
		nativeProps,
		onError,
	}: ComponentProps<"img"> & { lazyLoad: boolean; nativeProps: ComponentProps<"img"> }) =>
		createElement("img", {
			...nativeProps,
			className,
			src,
			alt: nativeProps.alt,
			loading: lazyLoad ? "lazy" : undefined,
			onError,
		}),
	ScrollView: ({ scrollY, style, children }: ComponentProps<"div"> & { scrollY: boolean }) =>
		createElement("div", { "data-scroll-y": scrollY, style }, children),
	Text: "span",
	View: ({ ariaHidden, ...props }: ComponentProps<"div"> & { ariaHidden?: boolean }) =>
		createElement("div", { ...props, "aria-hidden": ariaHidden }),
}));

test("sources disclose their count and keep a long list scrollable while copying the selected URL", async () => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	const container = document.createElement("div");
	const root = createRoot(container);
	const sources = Array.from({ length: 27 }, (_, index) => ({
		title: `Article ${index}`,
		url: `https://news.example.com/${index}`,
		site: `Provider metadata ${index}`,
	}));
	const run: Run = {
		id: "run",
		conversationId: "conversation",
		messageId: "reply",
		userMessageId: "question",
		status: "completed",
		activity: [{ label: "Search", sources }],
	};
	const render = (value: Run | null) => act(async () => root.render(createElement(MessageSources, { run: value })));
	const click = (name: string) =>
		act(async () => {
			const button = container.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`);
			expect(button).toBeTruthy();
			button?.click();
		});
	try {
		await render(null);
		expect(container.textContent).toBe("");
		await render(run);
		expect(container.textContent).toBe("27 个来源");
		expect(container.querySelector("img")).toBeNull();
		await click("展开27 个来源");
		const scroll = container.querySelector<HTMLElement>("[data-scroll-y=true]");
		expect(scroll?.style.height).toContain("var(--text-caption--line-height)");
		expect(scroll?.style.height).toContain("6");
		expect(scroll?.querySelectorAll("button")).toHaveLength(27);
		const lastSource = scroll?.querySelector("button:last-child");
		expect(lastSource?.childElementCount).toBe(2);
		expect(lastSource?.textContent).toBe("Article 26");
		const favicon = lastSource?.firstElementChild?.querySelector("img");
		expect(favicon?.getAttribute("src")).toBe("https://news.example.com/favicon.ico");
		expect(favicon?.getAttribute("loading")).toBe("lazy");
		expect(favicon?.parentElement?.getAttribute("aria-hidden")).toBe("true");
		await act(async () => favicon?.dispatchEvent(new Event("error")));
		expect(lastSource?.querySelector("img")).toBeNull();
		expect(lastSource?.firstElementChild?.classList.contains("mini-message-source-favicon-fallback")).toBe(true);
		await click("复制链接 Article 26");
		expect(clipboard).toHaveBeenCalledWith({ data: "https://news.example.com/26" });
		await click("收起27 个来源");
		expect(container.textContent).toBe("27 个来源");

		await render({
			...run,
			activity: [{ label: "Search", sources: [{ title: "Local note", url: "http://127.0.0.1/read" }] }],
		});
		await click("展开1 个来源");
		expect(container.querySelector<HTMLElement>("[data-scroll-y=false]")?.style.height).toContain("1");
		expect(container.querySelector("img")).toBeNull();
	} finally {
		await act(async () => root.unmount());
	}
});
