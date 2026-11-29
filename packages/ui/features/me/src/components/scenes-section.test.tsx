// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	scenes: [
		{
			scene: "chat",
			choice: null,
			payer: "platform",
			effective: { providerId: "p", model: "标准", payer: "platform" },
		},
		{
			scene: "task",
			choice: null,
			payer: "platform",
			effective: { providerId: "p", model: "标准", payer: "platform" },
		},
		{
			scene: "schedule",
			choice: "prv_mine",
			payer: "platform",
			effective: { providerId: "prv_mine", model: "m", payer: "platform" },
		},
		{ scene: "memory", choice: null, payer: "quota", effective: { providerId: "p", model: "标准", payer: "quota" } },
		{
			scene: "proactive",
			choice: null,
			payer: "platform",
			effective: { providerId: "p", model: "标准", payer: "platform" },
		},
	],
	failed: false,
}));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useSceneModels: () => ({
		data: state.failed ? undefined : { scenes: state.scenes },
		isError: state.failed,
	}),
	useProviders: () => ({
		data: {
			platformModels: [{ id: "mdl_standard", name: "标准", enabled: true, isDefault: true }],
			items: [
				{
					id: "prv_mine",
					scope: "user",
					name: "Mine",
					baseUrl: "https://x.example",
					protocol: "openai-chat",
					models: ["m"],
					enabled: true,
					keyConfigured: true,
					isDefault: false,
					origin: "cloud",
				},
			],
		},
	}),
}));

import { ScenesSection } from "./scenes-section.tsx";

function show(onOpenPage = vi.fn()) {
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ScenesSection onOpenPage={onOpenPage} />
		</I18nextProvider>,
	);
	return onOpenPage;
}

test("lists the five scenes, each with its model and who pays", () => {
	show();
	expect(screen.getByText("By scene")).toBeVisible();
	for (const name of ["Chat", "Tasks", "Schedules and reminders", "Memory", "Suggestions and imports"]) {
		expect(screen.getByText(name)).toBeVisible();
	}
	// Chat, tasks and proactive resolve to the same official model; the payer differs where set.
	expect(screen.getAllByText("标准 · On the platform")).toHaveLength(3);
	expect(screen.getByText("Mine · My key")).toBeVisible();
	expect(screen.getByText("标准 · My quota")).toBeVisible();
});

test("a row opens that scene's own page", async () => {
	const onOpenPage = show();
	await userEvent.click(screen.getByText("Memory"));
	expect(onOpenPage).toHaveBeenCalledWith("scene-memory");
});

test("a scene list that failed says so instead of a false summary", () => {
	state.failed = true;
	show();
	expect(screen.getByRole("alert")).toHaveTextContent("Unable to load this page");
});
