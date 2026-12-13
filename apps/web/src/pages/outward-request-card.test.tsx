// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { OutwardRequestCard } from "./outward-request-card.tsx";

const mutate = vi.fn();
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useOutwardActions: () => ({ ask: {}, act: { mutate, isPending: false, data: undefined, error: null } }),
}));

test("a visitor cancels a waiting request only after a second, inline confirmation", () => {
	const { getByText, queryByText } = render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<OutwardRequestCard
				card={{ id: "owr_1", state: "open", expiresAt: "2026-11-21T00:00:00Z" }}
				conversationId="cnv_1"
				canCancel
			/>
		</I18nextProvider>,
	);
	fireEvent.click(getByText("取消请求"));
	expect(mutate).not.toHaveBeenCalled();
	expect(getByText("确认取消这次转达？")).toBeTruthy();
	fireEvent.click(getByText("保留"));
	expect(queryByText("确认取消")).toBeNull();
	fireEvent.click(getByText("取消请求"));
	fireEvent.click(getByText("确认取消"));
	expect(mutate).toHaveBeenCalledWith({ id: "owr_1", input: { action: "cancel" } });
});

test("an owner opens the reply editor explicitly and must choose to share a private draft", () => {
	mutate.mockClear();
	const openLinked = vi.fn();
	const ui = render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<OutwardRequestCard
				card={{
					id: "ask",
					state: "open",
					expiresAt: "2030-01-01T00:00:00Z",
					owner: {
						visitConversationId: "visit",
						visitorName: "小黎",
						question: "几点开门？",
						why: "需确认",
						priorReply: null,
					},
				}}
				conversationId="main"
				draft="早上九点"
				openLinked={openLinked}
			/>
		</I18nextProvider>,
	);
	expect(ui.queryByRole("textbox")).toBeNull();
	fireEvent.click(ui.getByRole("button", { name: "打开访客会话" }));
	expect(openLinked).toHaveBeenCalledOnce();
	fireEvent.click(ui.getByRole("button", { name: "回复" }));
	expect(ui.getByRole("textbox")).toHaveFocus();
	expect(ui.getByRole("button", { name: "批准并发送回复" })).toBeDisabled();
	fireEvent.click(ui.getByText("填入主 Bot 的建议"));
	expect(ui.getByRole("textbox")).toHaveValue("早上九点");
	fireEvent.click(ui.getByText("取消"));
	expect(ui.queryByRole("textbox")).toBeNull();
	fireEvent.click(ui.getByText("回复"));
	expect(mutate).not.toHaveBeenCalled();
	fireEvent.click(ui.getByText("批准并发送回复"));
	expect(mutate).toHaveBeenCalledExactlyOnceWith({ id: "ask", input: { action: "reply", text: "早上九点" } });
});
