// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { QuestionCard as Card } from "@yonder/protocol";
import { DataProvider } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, useLocation } from "react-router";
import { expect, test, vi } from "vitest";
import { QuestionCard } from "./question-card.tsx";

const mutate = vi.hoisted(() => vi.fn());
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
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

function Path() {
	return <output>{useLocation().pathname}</output>;
}

function show(setting: Card["setting"], state: Card["state"] = "open", disconnected = false, target?: string) {
	mutate.mockClear();
	const card: Card = {
		...(setting ? { setting } : {}),
		state,
		...(target ? { settingDevice: { id: target, name: "MacBook Pro" } } : {}),
		version: 2,
		questions: [
			{ id: "setting", question: "试试深色模式？", kind: "single", options: [{ id: "confirm", label: "打开设置" }] },
		],
	};
	return render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<MemoryRouter>
				<DataProvider baseUrl="" appVersion="test" clientKind="web">
					<QuestionCard
						card={card}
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
