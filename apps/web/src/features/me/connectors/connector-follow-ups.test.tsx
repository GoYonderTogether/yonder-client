// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ConnectorFollowUp } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { ConnectorFollowUps } from "./connector-follow-ups.tsx";

const state = vi.hoisted(() => ({ act: vi.fn(), items: [] as ConnectorFollowUp[], granted: true }));
const target = {
	conversationId: "private",
	messageId: "card",
	requestId: "request",
	connectorId: "custom:wechat",
	connectionId: "local",
	deviceId: "mac",
	revision: 2,
} as const;
const grant = {
	id: target.connectionId,
	connectorId: target.connectorId,
	deviceId: "mac",
	deviceName: "Office",
	name: "微信",
	revision: 2,
};
const pending = { ...target, kind: "continuation", continuation: "pending" } as const;
const request = {
	kind: "request",
	messageId: "owner-note",
	conversationId: "private",
	source: "qq",
	clientNonce: "connector-follow-up:qq",
} as const;
const review = {
	...target,
	kind: "review",
	source: "wechat",
	scopePlan: { goalId: "goal", scheduleId: "plan" },
	clientNonce: "connector-follow-up:wechat",
} as const;
vi.mock("@yonder/ui-data", () => ({
	useConnectorFollowUps: () => ({ query: { isSuccess: true, data: { items: state.items } }, act: state.act }),
	useConnectors: () => ({ isSuccess: true, data: { items: state.granted ? [grant] : [] } }),
}));

function Location() {
	const { pathname, state } = useLocation();
	return (
		<output>
			{pathname}/{state?.statusMessageId}
		</output>
	);
}
function show() {
	return render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<MemoryRouter initialEntries={["/tasks"]}>
				<ConnectorFollowUps />
				<Location />
			</MemoryRouter>
		</I18nextProvider>,
	);
}
beforeEach(() => {
	state.act.mockReset();
	state.granted = true;
});
test.each([
	[request, "请 Bot 继续处理 QQ 接入"],
	[review, "请 Bot 核对微信计划的收录范围"],
] as const)(
	"the visible private reply is sent once and returns to the quoted message after delivery (%o)",
	async (item, body) => {
		state.items = [request, review];
		let delivered = () => {};
		state.act.mockReturnValue(
			new Promise<boolean>((resolve) => {
				delivered = () => resolve(true);
			}),
		);
		show();
		const button = screen.getByRole("button", { name: body });
		expect(button).toHaveAccessibleDescription(/原私聊.*不会授权/);
		expect(state.act).not.toHaveBeenCalled();
		fireEvent.click(button);
		fireEvent.click(button);
		expect(state.act).toHaveBeenCalledExactlyOnceWith(item, body, expect.any(AbortSignal));
		expect(screen.getByText("/tasks/")).toBeVisible();
		await act(async () => delivered());
		expect(await screen.findByText("/messages/private/" + item.messageId)).toBeVisible();
	},
);
test("an old grant can only continue its authorized check and pending has no confirmation control", () => {
	state.items = [pending];
	show();
	expect(screen.getByText(/已授权，等待 Bot/)).toBeVisible();
	expect(screen.queryByRole("button")).toBeNull();
	expect(state.act).not.toHaveBeenCalled();
});
test.each([
	{ deviceId: "different" },
	{ connectorId: "custom:other" as const },
	{ connectionId: "different" },
	{ revision: 1 },
])("an unrelated installation never receives the action (%o)", (change) => {
	state.items = [
		{ ...pending, ...change },
		{ ...review, ...change },
	];
	show();
	expect(screen.queryByText("接入待办")).toBeNull();
});
test("leaving the page cancels the check before submission", async () => {
	state.items = [{ ...pending, continuation: "failed" }];
	state.act.mockReturnValue(new Promise(() => {}));
	const page = show();
	fireEvent.click(screen.getByRole("button", { name: "继续检查" }));
	await waitFor(() => expect(state.act).toHaveBeenCalledOnce());
	page.unmount();
	expect(state.act.mock.calls[0]?.[2].aborted).toBe(true);
});
