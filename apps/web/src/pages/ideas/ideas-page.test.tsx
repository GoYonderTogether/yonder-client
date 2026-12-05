// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Goal } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AskMainBotProvider } from "../../app/ask-main-bot.tsx";
import { IdeasPage } from "./ideas-page.tsx";

const model = vi.hoisted(() => ({ goals: [] as Goal[], change: vi.fn(), ask: vi.fn() }));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useGoals: () => ({ data: { items: model.goals }, isError: false, isLoading: false }),
	useChangeGoal: () => ({ mutate: model.change, isPending: false, error: null }),
}));

const goal = (id: string, state: Goal["state"], extra: Partial<Goal> = {}): Goal => ({
	id,
	botId: "bot",
	conversationId: "cnv",
	title: `Goal ${id}`,
	outcome: `Outcome ${id}`,
	progress: null,
	nextStep: null,
	state,
	system: null,
	changedAt: "2026-11-20T00:00:00Z",
	...extra,
});

function show() {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<AskMainBotProvider value={model.ask}>
				<IdeasPage />
			</AskMainBotProvider>
		</I18nextProvider>,
	);
}

beforeEach(() => {
	model.change.mockReset();
	model.ask.mockReset();
});
afterEach(cleanup);

test("only proposed goals are ideas; each can be adopted, ignored or talked over with the main Bot", () => {
	model.goals = [goal("a", "proposed"), goal("b", "active"), goal("c", "proposed", { system: "onboarding" })];
	show();
	expect(screen.getByText("Goal a")).toBeVisible();
	expect(screen.queryByText("Goal b")).toBeNull();
	expect(screen.queryByText("Goal c")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Adopt" }));
	expect(model.change).toHaveBeenLastCalledWith({ id: "a", action: "confirm" });
	fireEvent.click(screen.getByRole("button", { name: "Ignore" }));
	expect(model.change).toHaveBeenLastCalledWith({ id: "a", action: "stop" });
	fireEvent.click(screen.getByRole("button", { name: "Talk it over" }));
	expect(model.ask).toHaveBeenCalledWith(expect.stringContaining("Goal a"), true);
	expect(screen.getByText("That's all for now")).toBeVisible();
});

test("with no proposed goal the page says so and shows no closing line", () => {
	model.goals = [goal("b", "active")];
	show();
	expect(screen.getByText(/No ideas yet/)).toBeVisible();
	expect(screen.queryByText("That's all for now")).toBeNull();
});
