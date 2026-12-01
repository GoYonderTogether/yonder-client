// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { ItemDetail, TaskSessionModel } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	save: vi.fn(),
	model: {} as TaskSessionModel,
}));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useProviders: () => ({
		data: {
			platformModels: [
				{ id: "mdl_standard", name: "DeepSeek", enabled: true, isDefault: true, efforts: ["low", "high"] },
				{ id: "mdl_alternative", name: "GLM", enabled: true, isDefault: false },
			],
			items: [],
		},
	}),
	useTaskSessionModel: () => ({ data: state.model, isError: false }),
	useTaskSessionModelActions: () => ({ save: { mutate: state.save, isPending: false } }),
}));
vi.mock("@yonder/ui-shell", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-shell")>()),
	useShellChrome: () => ({ mode: "wide", desktop: true }),
}));
vi.mock("../lib/local-chatgpt-choices.ts", () => ({
	useLocalChatGptChoices: () => [{ id: "local:test", name: "GPT", source: "local", usable: true }],
}));

import { ItemModelDialog } from "./item-model-dialog.tsx";

const item = { id: "cnv_task", title: "Weekly report" } as unknown as ItemDetail;

function show(model: Partial<TaskSessionModel>) {
	state.save.mockReset();
	state.model = {
		choice: null,
		effective: { model: "deepseek-flash", providerId: "mdl_standard", payer: "platform" },
		...model,
	};
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<ItemModelDialog item={item} onClose={vi.fn()} />
		</I18nextProvider>,
	);
}

test("a session follows its Bot until the user picks an allowed model", async () => {
	show({ assignedChoice: "mdl_alternative", assignedEffort: "high" });
	expect(screen.getByRole("radio", { name: "Use the model assigned by the Bot" })).toBeChecked();
	expect(screen.getByText("GLM · High")).toBeVisible();
	expect(screen.getByRole("radio", { name: "GPT" })).toBeDisabled();
	await userEvent.click(screen.getByRole("radio", { name: "DeepSeek" }));
	expect(state.save).toHaveBeenCalledWith({ choice: "mdl_standard", effort: null });
});

test("following again saves a null choice and clears its effort", async () => {
	show({ choice: "mdl_standard", effort: "high" });
	expect(screen.getByRole("radio", { name: "DeepSeek" })).toBeChecked();
	await userEvent.click(screen.getByRole("radio", { name: "Follow the Bot and scene" }));
	expect(state.save).toHaveBeenCalledWith({ choice: null, effort: null });
});

test("offers only allowed models and effort levels supported by the selected model", async () => {
	show({ choice: "mdl_standard", allowedModelChoices: ["mdl_standard"] });
	expect(screen.getByRole("radio", { name: "DeepSeek" })).toBeChecked();
	expect(screen.queryByRole("radio", { name: "GLM" })).not.toBeInTheDocument();
	await userEvent.click(screen.getByRole("button", { name: /^Reasoning effort/ }));
	expect(screen.queryByRole("option", { name: "Medium" })).not.toBeInTheDocument();
	await userEvent.click(screen.getByRole("option", { name: "High" }));
	expect(state.save).toHaveBeenCalledWith({ effort: "high" });
});
