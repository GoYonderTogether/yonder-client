// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { MeetingChatLine } from "./meeting-chat-line.tsx";

test("message links and the optional source action are siblings, and raw HTML or remote images never load", () => {
	const onOpen = vi.fn();
	const item = {
		kind: "message",
		id: "row",
		messageId: "source",
		sender: "owner",
		atMs: 26000,
		text: "**范围** [原文](https://example.org/notes) [危险](javascript:alert) ![图片](https://example.org/x) <script>bad()</script>",
	} as const;
	const view = (action?: typeof onOpen) => (
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<MeetingChatLine item={item} onOpen={action} />
		</I18nextProvider>
	);
	const { container, rerender } = render(view(onOpen));
	expect(container.querySelector("strong")).toHaveTextContent("范围");
	expect(container.querySelector("time")).toHaveTextContent("00:26");
	expect(container.querySelector("img,script,button a")).toBeNull();
	const link = screen.getByRole("link");
	expect(link).toHaveAttribute("href", "https://example.org/notes");
	link.addEventListener("click", (e) => e.preventDefault());
	fireEvent.click(link);
	expect(onOpen).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "在会话里打开这条消息" }));
	expect(onOpen).toHaveBeenCalledWith("source");
	rerender(view());
	expect(screen.queryByRole("button")).toBeNull();
	expect(screen.getByRole("link")).toBeVisible();
});
