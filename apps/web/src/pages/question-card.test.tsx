// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { QuestionCard as Card } from "@yonder/protocol";
import { DataProvider } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { QuestionCard } from "./question-card.tsx";

const devices = vi.hoisted(() => vi.fn());
const mutate = vi.hoisted(() => vi.fn());
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useDevices: () => devices() ?? {},
	useSessions: () => ({
		data: {
			items: [
				{ deviceId: "other", current: false },
				{ deviceId: "here", current: true },
			],
		},
	}),
	useQuestionCardAction: () => ({ mutate, isPending: false }),
}));

beforeEach(() => {
	devices.mockReset();
});

function Path() {
	return <output>{useLocation().pathname}</output>;
}

function show(
	setting: Card["setting"],
	state: Card["state"] = "open",
	disconnected = false,
	target?: string,
	createdAt = new Date().toISOString(),
) {
	mutate.mockClear();
	const card: Card = {
		...(setting ? { setting } : {}),
		state,
		...(target ? { settingDevice: { id: target, name: "MacBook Pro" } } : {}),
		version: 2,
		questions: [
			{
				id: "setting",
				question: setting === "connector-terminal" ? "允许在 MacBook Pro 上使用终端？" : "试试深色模式？",
				kind: "single",
				options: [{ id: "confirm", label: "打开设置" }],
			},
		],
	};
	return render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<MemoryRouter>
				<DataProvider baseUrl="" appVersion="test" clientKind="web">
					<QuestionCard
						card={card}
						createdAt={createdAt}
						botId="bot"
						conversationId="conv"
						id="msg"
						personId="test"
						attachments={[]}
						disconnected={disconnected}
					/>
					<Path />
				</DataProvider>
			</MemoryRouter>
		</I18nextProvider>,
	);
}

test("changing selection only commits the last choice after Apply, without sending the value to chat", async () => {
	show("theme");
	const apply = screen.getByRole("button", { name: "应用" });
	expect(apply).toBeDisabled();
	fireEvent.click(screen.getByText("浅色"));
	fireEvent.click(screen.getByText("深色"));
	expect(mutate).not.toHaveBeenCalled();
	fireEvent.click(apply);
	await waitFor(() => expect(mutate).toHaveBeenCalledOnce());
	expect(document.documentElement.dataset.theme).toBe("dark");
	expect(mutate.mock.calls[0]?.[0]).toEqual({
		version: 2,
		clientNonce: expect.any(String),
		action: "answer",
		answers: [{ questionId: "setting", optionIds: ["confirm"] }],
	});
});

test("opening the sender's settings uses the client route", () => {
	show("bot-profile");
	fireEvent.click(screen.getByRole("button", { name: "打开设置" }));
	expect(screen.getByText("/me/bots/bot/profile")).toBeVisible();
	expect(mutate).toHaveBeenCalledOnce();
});

test("unknown setting cannot confirm via fallback prompt", () => {
	show("unknown" as Card["setting"]);
	expect(screen.queryByRole("radio")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "跳过" }));
	expect(mutate.mock.calls[0]?.[0]).toMatchObject({ action: "skip" });
});

test("offline controls cannot mutate", () => {
	show("theme", "open", true);
	expect(screen.getByRole("button", { name: "跳过" })).toBeDisabled();
	expect(screen.getByRole("button", { name: "应用" })).toBeDisabled();
});

test.each([
	["theme", "已更新设置"],
	["account", "已打开设置"],
] as const)("completed %s is a read-only receipt", (setting, label) => {
	show(setting, "answered");
	expect(screen.getByText(label)).toBeVisible();
	expect(screen.queryByRole("button")).toBeNull();
});

test("a different session of this account does not authorize the current device", () => {
	show("theme", "open", false, "other");
	expect(screen.getByText(/MacBook Pro/)).toBeVisible();
	expect(screen.queryByRole("button")).toBeNull();
	expect(screen.queryByRole("radio")).toBeNull();
});
test("the targeted session can operate the card", () => {
	show("theme", "open", false, "here");
	expect(screen.getByRole("button", { name: "应用" })).toBeVisible();
});

test.each([
	["online", "请在 MacBook Pro 上操作"],
	["offline", "目标设备不在线"],
	["missing", "当前不可用"],
] as const)("a legacy connector card distinguishes a %s target without granting access", (status, message) => {
	devices.mockReturnValue({
		data: { items: status === "missing" ? [] : [{ id: "other", name: "MacBook Pro", platform: "macos", status }] },
	});
	show("connector-terminal", "open", false, "other");
	if (status !== "online") expect(screen.getByRole("alert").querySelector("svg")).toBeTruthy();
	expect(screen.getByText(new RegExp(message))).toBeVisible();
	expect(screen.queryByRole("button", { name: "允许授权" })).toBeNull();
	expect(mutate).not.toHaveBeenCalled();
});

test.each([{ isError: true }, { isPaused: true }, { data: { items: [], snapshotUnavailable: true } }])(
	"unknown device state offers retry without assuming the target is gone",
	(result) => {
		const refetch = vi.fn();
		devices.mockReturnValue({ ...result, refetch });
		show("connector-apple-calendar", "open", false, "other");
		expect(screen.getByText("无法加载设备列表")).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "重试" }));
		expect(refetch).toHaveBeenCalledOnce();
		expect(mutate).not.toHaveBeenCalled();
	},
);

test("a verified same-host desktop still offers local handoff", () => {
	devices.mockReturnValue({
		data: { items: [{ id: "other", status: "online", topology: { sameHostWithCurrent: true } }] },
	});
	show("connector-terminal", "open", false, "other");
	expect(screen.getByRole("button", { name: "在 MacBook Pro 上打开" })).toBeEnabled();
	expect(mutate).not.toHaveBeenCalled();
});

test("an offline phone is not sent to a computer for activation", () => {
	devices.mockReturnValue({ data: { items: [{ id: "other", status: "offline", platform: "ios" }] } });
	show("connector-apple-photos", "open", false, "other");
	expect(screen.getByText(/离线/)).toBeVisible();
	expect(screen.queryByText(/电脑/)).toBeNull();
	expect(mutate).not.toHaveBeenCalled();
});

test("an expired Mac permission card cannot confirm or open settings again", () => {
	show("system-permissions", "open", false, "here", new Date(Date.now() - 600_100).toISOString());
	expect(screen.getByText("授权请求已过期，请在聊天中重新发起。")).toBeVisible();
	expect(screen.queryByRole("button")).toBeNull();
	expect(mutate).not.toHaveBeenCalled();
});
test("a named Mac permission receipt never claims it merely opened settings", () => {
	show("system-permissions", "answered", false, "here");
	expect(screen.queryByText("已打开设置")).toBeNull();
});

test("a failed refresh does not retain a same-host shortcut for a non-connector card", () => {
	devices.mockReturnValue({
		isError: true,
		data: { items: [{ id: "other", status: "online", topology: { sameHostWithCurrent: true } }] },
	});
	show("theme", "open", false, "other");
	expect(screen.getByText(/MacBook Pro/)).toBeVisible();
	expect(screen.queryByRole("button")).toBeNull();
});
