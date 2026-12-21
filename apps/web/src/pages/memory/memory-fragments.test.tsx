// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { MemoryMarkdown } from "./memory-markdown.tsx";

test("local links select exact text across emphasis and never pick one of several matching phrases", () => {
	const file = {
		path: "/notes/meeting.md",
		title: "会面",
		kind: "note" as const,
		links: [],
		sources: [],
		updatedAt: "2026-12-21T00:00:00Z",
		updatedBy: "user",
		updatedByName: null,
		userEdited: false,
		draft: false,
		limit: { length: 10000, unit: "bytes" as const },
		visibility: "private" as const,
		version: 1,
		content: "[查看](#:~:text=西门外) [重复](#:~:text=碰面) [标题](#路线)\n\n## 路线\n\n在**西门**外碰面，改天再碰面。",
	};
	const { container } = render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<MemoryMarkdown file={file} onOpen={vi.fn()} />
		</I18nextProvider>,
	);
	const scroll = vi.fn();
	for (const element of container.querySelectorAll("p,h2")) element.scrollIntoView = scroll;
	fireEvent.click(screen.getByText("查看"));
	expect(document.getSelection()?.toString()).toBe("西门外");
	fireEvent.click(screen.getByText("重复"));
	expect(scroll).toHaveBeenCalledTimes(1);
	fireEvent.click(screen.getByText("标题"));
	expect(document.getSelection()?.toString()).toBe("路线");
});
