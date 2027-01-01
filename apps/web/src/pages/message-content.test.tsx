// @vitest-environment jsdom
import { act, fireEvent, render } from "@testing-library/react";
import type { DeviceFileReference } from "@yonder/chat-model";
import { parseMessage } from "@yonder/chat-presentation";
import { createI18n } from "@yonder/ui-i18n";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { MessageContent } from "./message-content.tsx";

function StubDeviceFileLink({ reference, label }: { reference: DeviceFileReference; label?: ReactNode }) {
	return <span>{label ?? reference.path}</span>;
}

test.each([false, true])(
	"preserves pasted separators and soft breaks in person messages (deviceFiles=%s)",
	(deviceFiles) => {
		const url = "https://example.org/status";
		const body = `1: updated: 123\n=== 4. 检查地址 ===\n${url}\n=== 5. 查看结果 ===\n200`;
		const { container } = render(
			<MessageContent body={body} fromPerson DeviceFileLink={deviceFiles ? StubDeviceFileLink : undefined} />,
		);
		expect(container.querySelector("mark")).toBeNull();
		expect(container.textContent).toBe(body);
		expect(container.querySelector("a")?.getAttribute("href")).toBe(url);
		expect(container.querySelector(".message-content-paragraph")?.classList.contains("whitespace-pre-wrap")).toBe(true);
	},
);

test.each([false, true])(
	"keeps person line spacing and indents with inline content (deviceFiles=%s)",
	(deviceFiles) => {
		const url = "https://example.org";
		const path = "~/Documents/notes.md";
		const body = `第一行\n\n\n第四行\n\n\n\n**第八行**\n    请准时\n  ${url}\n    \`${path}\``;
		const { container } = render(
			<MessageContent body={body} fromPerson DeviceFileLink={deviceFiles ? StubDeviceFileLink : undefined} />,
		);
		expect(container.querySelector(".message-content-paragraph")?.textContent).toBe(
			`第一行\n\n\n第四行\n\n\n\n第八行\n    请准时\n  ${url}\n    ${path}`,
		);
		expect(container.querySelector("strong")?.textContent).toBe("第八行");
		expect(container.querySelector("a")?.getAttribute("href")).toBe(url);
		expect(container.querySelector(deviceFiles ? "span" : "code")?.textContent).toBe(path);
	},
);

test("keeps Markdown blocks and bot paragraphs separate", () => {
	const { container, rerender } = render(<MessageContent fromPerson body={"说明\n\n- 一\n- 二"} />);
	expect(container.querySelectorAll("li")).toHaveLength(2);
	rerender(<MessageContent body={"第一段\n\n\n第二段"} />);
	expect(container.querySelectorAll("p")).toHaveLength(2);
});

test("preserves person Markdown and code, and keeps intentional highlights in bot replies", () => {
	const { container, rerender } = render(<MessageContent fromPerson body={"**标题** `a == b`"} />);
	expect(container.querySelector("strong")?.textContent).toBe("标题");
	expect(container.querySelector("code")?.textContent).toBe("a == b");
	rerender(<MessageContent body="==重点==" />);
	expect(container.querySelector("mark")?.textContent).toBe("重点");
});

test("renders Markdown without executing raw HTML, unsafe links or loading images", () => {
	const { container, getByText } = render(
		<MessageContent
			body={
				"**Answer**\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1))\n\n![external](https://example.org/image.png)"
			}
		/>,
	);
	expect(getByText("Answer").tagName).toBe("STRONG");
	expect(container.querySelector("script")).toBeNull();
	expect(container.querySelector("img")).toBeNull();
	expect(container.querySelector("a")?.getAttribute("href") ?? "").not.toMatch(/^javascript:/i);
});

test("local URLs and private references remain text outside an authorized chat", () => {
	const { container, getByText } = render(
		<MessageContent body={"[本机地址](file:///private/report.md) [私有文件](yonder-file:connection/report.md)"} />,
	);
	expect(getByText(/本机地址.*私有文件/u)).toBeTruthy();
	expect(container.querySelector("a,button")).toBeNull();
});

test("archive citations only activate known stable sources, while HTML and diagrams stay inert", () => {
	const open = vi.fn();
	const { container, getByRole, getByText } = render(
		<I18nextProvider i18n={createI18n("en")}>
			<MessageContent
				body={[
					"[evidence](#batch-2) [unavailable](#batch-9)",
					"<script>alert(1)</script>",
					"![external](https://example.org/photo.jpg)",
					`\`\`\`mermaid\ngraph TD; A-->B\n\`\`\``,
				].join("\n\n")}
				sourceAction={(id) => (id === "batch-2" ? () => open(id) : undefined)}
			/>
		</I18nextProvider>,
	);
	fireEvent.click(getByRole("button", { name: "evidence" }));
	expect(open).toHaveBeenCalledExactlyOnceWith("batch-2");
	expect(getByText("unavailable").tagName).toBe("SPAN");
	expect(container.querySelector("script,img")).toBeNull();
	expect(container.querySelector("pre")?.textContent).toContain("graph TD; A-->B");
});

test.each(["https://yonder.zethai.cn", "https://example.org/path?q=1"])(
	"keeps Chinese punctuation after %s out of the link",
	(url) => {
		const { container, getByText } = render(<MessageContent body={`查看 ${url}。后文`} />);
		const link = getByText(url);
		expect(link.getAttribute("href")).toBe(url);
		expect(container.textContent).toBe(`查看 ${url}。后文`);
	},
);

test("offers a break after @ only when a mail link displays its own address", () => {
	const body = [
		"person@example.net",
		'[team@example.net](mailto:team@example.net "Team")',
		"[联系](mailto:person@example.net)",
		"[other@example.net](mailto:person@example.net)",
		"[team@example.net](https://example.org)",
	].join(" ");
	const { container } = render(<MessageContent body={body} />);
	const links = container.querySelectorAll("a");
	expect(container.querySelectorAll("wbr")).toHaveLength(2);
	expect(links[0]?.querySelector("wbr")?.previousSibling?.textContent).toBe("person@");
	expect(links[0]?.querySelector("wbr")?.nextSibling?.textContent).toBe("example.net");
	expect(links[1]?.querySelector("wbr")).toBeTruthy();
	expect(links[1]?.textContent).toBe("team@example.net");
	expect(links[1]?.getAttribute("href")).toBe("mailto:team@example.net");
	expect(links[1]?.title).toBe("Team");
});

test("preserves explicit links, Chinese paths, normal links and code", () => {
	const body = [
		"[明确](https://example.com/中文。路径)",
		"[https://example.com/中文。路径](https://example.com/中文。路径)",
		"<https://example.com/中文。路径>",
		"https://example.com/中文路径",
		"https://example.com/中文。路径",
		"https://example.org/path",
		"http://example.net/path",
		"www.example.net/path",
		"person@example.net",
		"`https://example.com。行内代码`",
		"```\nhttps://example.com。代码块\n```",
	].join("\n\n");
	const { container } = render(<MessageContent body={body} />);
	const links = [...container.querySelectorAll("a")];
	expect(links).toHaveLength(9);
	expect(links.slice(0, 3).map((link) => decodeURI(link.getAttribute("href") ?? ""))).toEqual([
		"https://example.com/中文。路径",
		"https://example.com/中文。路径",
		"https://example.com/中文。路径",
	]);
	expect(decodeURI(links[3]?.getAttribute("href") ?? "")).toBe("https://example.com/中文路径");
	expect(decodeURI(links[4]?.getAttribute("href") ?? "")).toBe("https://example.com/中文。路径");
	expect(links[5]?.getAttribute("href")).toBe("https://example.org/path");
	expect(links[6]?.getAttribute("href")).toBe("http://example.net/path");
	expect(links[7]?.getAttribute("href")).toBe("http://www.example.net/path");
	expect(links[8]?.getAttribute("href")).toBe("mailto:person@example.net");
	expect(container.querySelectorAll("code")).toHaveLength(2);
	expect(container.querySelector("code")?.textContent).toBe("https://example.com。行内代码");
	expect(container.querySelectorAll("code")[1]?.textContent).toBe("https://example.com。代码块");
});

test("does not alter explicit links whose destinations contain a Chinese full stop", () => {
	const body = [
		"[名称](https://example.org。站点)",
		"[https://example.org。站点](https://example.org。站点)",
		"[路径](https://example.org/path?q=1。站点)",
		"<https://example.org。站点>",
		"[引用][site]",
		"[site]: https://example.org。站点",
		"https://yonder.zethai.cn。后文",
	].join("\n\n");
	const { container } = render(<MessageContent body={body} />);
	const links = [...container.querySelectorAll("a")];
	expect(links).toHaveLength(6);
	expect(links.slice(0, 5).map((link) => decodeURI(link.getAttribute("href") ?? ""))).toEqual([
		"https://example.org。站点",
		"https://example.org。站点",
		"https://example.org/path?q=1。站点",
		"https://example.org。站点",
		"https://example.org。站点",
	]);
	expect(links[5]?.getAttribute("href")).toBe("https://yonder.zethai.cn");
});

test("leaves an ambiguous bare link alone when the same link is also explicit", () => {
	const url = "https://example.com。中国";
	const { container } = render(<MessageContent body={`[${url}](${url})\n\n${url}`} />);
	const links = [...container.querySelectorAll("a")];
	expect(links).toHaveLength(2);
	expect(links.map((link) => decodeURI(link.getAttribute("href") ?? ""))).toEqual([url, url]);
});

test("updates the link correctly while a message streams", () => {
	const { container, rerender } = render(<MessageContent body="查看 https://yonder.zethai.cn" />);
	for (const suffix of ["。", "。后", "。后文"]) {
		rerender(<MessageContent body={`查看 https://yonder.zethai.cn${suffix}`} />);
		expect(container.querySelector("a")?.getAttribute("href")).toBe("https://yonder.zethai.cn");
		expect(container.textContent).toBe(`查看 https://yonder.zethai.cn${suffix}`);
	}
});

test("keeps a quote as its own block and a path as inline code", () => {
	const { container } = render(
		<MessageContent body={"你说过：\n> 转写质量太差。\n\n改动在 `src/pages/message-content.tsx`。"} />,
	);
	const quote = container.querySelector("blockquote");
	expect(quote?.className).toContain("message-content-blockquote");
	expect(quote?.textContent).toBe("转写质量太差。");
	const code = container.querySelector("code");
	expect(code?.className).toBe("message-content-inline-code");
	expect(code?.textContent).toBe("src/pages/message-content.tsx");
	expect(container.querySelector("pre")).toBeNull();
});

test("keeps Markdown tables semantic and skips tables that fit", () => {
	const { getByRole } = render(<MessageContent body={"| 项目 | 内容 |\n| --- | --- |\n| 目标 | 示例 |"} />);
	expect(getByRole("table").getAttribute("tabindex")).toBeNull();
	expect(getByRole("columnheader", { name: "项目" })).toBeTruthy();
	expect(getByRole("cell", { name: "目标" })).toBeTruthy();
});

test("only overflowing tables enter the tab order as the available width changes", () => {
	let resize: () => void = () => {};
	vi.stubGlobal(
		"ResizeObserver",
		class {
			constructor(update: () => void) {
				resize = update;
			}
			observe() {}
			disconnect() {}
		},
	);
	try {
		const { getByRole } = render(<MessageContent body={"| 项目 | 内容 |\n| --- | --- |\n| 目标 | 示例 |"} />);
		const table = getByRole("table");
		let width = 320;
		Object.defineProperties(table, {
			clientWidth: { get: () => width },
			scrollWidth: { value: 420 },
		});
		resize();
		expect(table.tabIndex).toBe(0);
		width = 420;
		resize();
		expect(table.getAttribute("tabindex")).toBeNull();
	} finally {
		vi.unstubAllGlobals();
	}
});

test("renders the complete received text immediately with Markdown formatting", () => {
	const { container, rerender } = render(<MessageContent body="**你好👨**" streaming />);
	expect(container.querySelector("strong")?.firstChild).toMatchObject({
		nodeType: Node.TEXT_NODE,
		textContent: "你好👨",
	});
	const text = "你好👨‍👩‍👧‍👦é";
	rerender(<MessageContent body={`**${text}**`} streaming />);
	expect(container.querySelector("strong")?.firstChild).toMatchObject({ nodeType: Node.TEXT_NODE, textContent: text });
	rerender(<MessageContent body={`**${text}**`} />);
	expect(container.querySelector("strong")?.textContent).toBe(text);
});

test("retains file extensions, full accessible names and destinations without changing ordinary links", () => {
	const name = "这是一份很长很长很长的需求说明.pdf";
	const { container, getByRole } = render(
		<MessageContent body={`[${name}](/files/report.pdf) [普通长链接](https://example.org/report.pdf)`} />,
	);
	const file = getByRole("link", { name });
	expect(file.getAttribute("href")).toBe("/files/report.pdf");
	expect(file.querySelector("span:last-child")?.textContent).toBe(".pdf");
	expect(file.textContent).toBe(name);
	expect(container.querySelectorAll(".message-file-link")).toHaveLength(1);
});

test("copies only code, resets success after 2.5 seconds and reports clipboard failures", async () => {
	vi.useFakeTimers();
	const writeText = vi.fn().mockResolvedValue(undefined);
	vi.stubGlobal("navigator", { clipboard: { writeText } });
	try {
		const { container, getByRole, unmount } = render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<MessageContent body={"```js\nconst answer = 42;\n```"} />
			</I18nextProvider>,
		);
		await act(async () => fireEvent.click(getByRole("button", { name: "复制" })));
		expect(writeText).toHaveBeenCalledExactlyOnceWith("const answer = 42;");
		expect(getByRole("button", { name: "已复制" })).toBeTruthy();
		act(() => vi.advanceTimersByTime(2499));
		expect(getByRole("button", { name: "已复制" })).toBeTruthy();
		act(() => vi.advanceTimersByTime(1));
		expect(getByRole("button", { name: "复制" })).toBeTruthy();
		await act(async () => fireEvent.click(getByRole("button", { name: "复制" })));
		expect(getByRole("button", { name: "已复制" })).toBeTruthy();
		writeText.mockRejectedValueOnce(new Error("Denied"));
		await act(async () => fireEvent.click(getByRole("button", { name: "已复制" })));
		expect(getByRole("alert").textContent).toBe("复制失败");
		expect(getByRole("button", { name: "复制" })).toBeTruthy();
		expect(container.querySelector("pre code")?.textContent).toBe("const answer = 42;");
		unmount();
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	}
});

test("only completed messages with references enabled turn named web links into pills", () => {
	const body = "[report](https://example.org) [plain](https://name@example.org)";
	const { container, rerender } = render(<MessageContent body={body} />);
	const pills = () => container.querySelectorAll(".message-web-reference");
	expect(pills()).toHaveLength(0);
	rerender(<MessageContent body={body} enableReferences streaming />);
	expect(pills()).toHaveLength(0);
	rerender(<MessageContent body={body} enableReferences />);
	expect(Array.from(pills(), (link) => link.textContent)).toEqual(["report"]);
	expect(pills()[0]?.querySelector(".lucide-link")).toBeVisible();
	rerender(<MessageContent body={body} searchPreview={{ nodes: parseMessage(body), highlight: (_, text) => text }} />);
	expect(pills()[0]?.querySelector(".lucide-link")).toBeVisible();
	expect(container.querySelector("a")).toBeNull();
});
