// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { TaskSessionModel } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	save: vi.fn(),
	saveError: false,
	model: undefined as TaskSessionModel | undefined,
	modelError: false,
	providersError: false,
	missingProviders: false,
	refetchModel: vi.fn(),
	refetchProviders: vi.fn(),
}));
beforeEach(() => {
	state.saveError = state.modelError = state.providersError = state.missingProviders = false;
	state.refetchModel.mockReset();
	state.refetchProviders.mockReset();
});
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useProviders: () => ({
		isError: state.providersError,
		refetch: state.refetchProviders,
		data: state.missingProviders
			? undefined
			: {
					platformModels: [
						{ id: "mdl_standard", name: "DeepSeek", enabled: true, isDefault: true, efforts: ["low", "high"] },
						{ id: "mdl_alternative", name: "GLM", enabled: true, isDefault: false },
					],
					items: [],
				},
	}),
	useTaskSessionModel: () => ({ data: state.model, isError: state.modelError, refetch: state.refetchModel }),
	useTaskSessionModelActions: () => ({ save: { mutate: state.save, isPending: false, isError: state.saveError } }),
}));

import { AppNoticeProvider } from "../features/shared/notice.tsx";
import { ItemModelPicker } from "./item-model-picker.tsx";

function show(model: Partial<TaskSessionModel>) {
	state.save.mockReset();
	state.model = {
		choice: null,
		effective: { model: "deepseek-flash", providerId: "mdl_standard", payer: "platform" },
		...model,
	};
	return renderPicker();
}

function renderPicker() {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<ItemModelPicker itemId="cnv_task" />
		</I18nextProvider>,
	);
}

test("a session follows its Bot until the user picks an allowed model", async () => {
	show({ assignedChoice: "mdl_alternative", assignedEffort: "high" });
	expect(screen.getByText("High")).toBeVisible();
	await userEvent.click(screen.getByRole("button", { name: "Model Yonder Auto" }));
	expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	expect(screen.getByRole("menuitemradio", { name: "Use the model assigned by the assistant" })).toBeChecked();

	await userEvent.click(screen.getByRole("menuitemradio", { name: "Yonder Auto" }));
	expect(state.save).toHaveBeenCalledWith({ choice: "mdl_standard", effort: null });
});

test("following again saves a null choice and clears its effort", async () => {
	show({ choice: "mdl_standard", effort: "high" });
	await userEvent.click(screen.getByRole("button", { name: "Model Yonder Auto" }));
	expect(screen.getByRole("menuitemradio", { name: "Yonder Auto" })).toBeChecked();
	await userEvent.click(screen.getByRole("menuitemradio", { name: "Follow the assistant" }));
	expect(state.save).toHaveBeenCalledWith({ choice: null, effort: null });
});

test("offers only allowed models and effort levels supported by the selected model", async () => {
	show({ choice: "mdl_standard", allowedModelChoices: ["mdl_standard"] });
	await userEvent.click(screen.getByRole("button", { name: "Model Yonder Auto" }));
	expect(screen.getByRole("menuitemradio", { name: "Yonder Auto" })).toBeChecked();
	expect(screen.queryByRole("menuitemradio", { name: "GLM" })).not.toBeInTheDocument();
	await userEvent.click(screen.getByRole("button", { name: /^Reasoning effort/ }));
	expect(screen.queryByRole("menuitemradio", { name: "Medium" })).not.toBeInTheDocument();
	await userEvent.click(screen.getByRole("menuitemradio", { name: "High" }));
	expect(state.save).toHaveBeenCalledWith({ effort: "high" });
});

test("following shows the effective model and effort without writing a choice", async () => {
	show({ effectiveChoice: "mdl_standard", effectiveEffort: "low" });
	expect(screen.getByRole("button", { name: "Model Yonder Auto" })).toBeVisible();
	expect(screen.getByText("Low")).toBeVisible();
	expect(state.save).not.toHaveBeenCalled();
});

test("an incomplete session response identifies only the model as unavailable", () => {
	state.model = {} as TaskSessionModel;
	renderPicker();
	expect(screen.getByRole("status")).toHaveTextContent("Model unavailable");
	expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

test("retry only fetches the failed session when providers are cached", async () => {
	state.model = undefined;
	state.saveError = state.modelError = state.providersError = true;
	renderPicker();
	await userEvent.click(screen.getByRole("button", { name: "Retry loading models" }));
	expect(state.refetchModel).toHaveBeenCalledTimes(1);
	expect(state.refetchProviders).not.toHaveBeenCalled();
});

test("retry only fetches missing providers when the session is cached", async () => {
	state.missingProviders = state.providersError = true;
	show({});
	await userEvent.click(screen.getByRole("button", { name: "Retry loading models" }));
	expect(state.refetchProviders).toHaveBeenCalledTimes(1);
	expect(state.refetchModel).not.toHaveBeenCalled();
});

test("a background refresh failure keeps cached choices usable", async () => {
	state.providersError = state.modelError = true;
	show({ choice: "mdl_standard" });
	await userEvent.click(screen.getByRole("button", { name: "Model Yonder Auto" }));
	expect(screen.getByRole("menuitemradio", { name: "Yonder Auto" })).toBeChecked();
	expect(screen.queryByText("GLM")).toBeNull();
});

test("a rejected model selection keeps the current picker available, then withdraws after recovery", () => {
	state.model = { choice: null, effective: { model: "deepseek-flash", providerId: "mdl_standard", payer: "platform" } };
	const i18n = createI18n("en");
	const view = () => (
		<I18nextProvider i18n={i18n}>
			<AppNoticeProvider>
				<ItemModelPicker itemId="item" />
			</AppNoticeProvider>
		</I18nextProvider>
	);
	state.saveError = true;
	const { rerender } = render(view());
	expect(screen.getByRole("button", { name: "Model Yonder Auto" })).toBeEnabled();
	expect(screen.getByText(i18n.t("models.modelSaveFailed")).closest(".app-notice")).not.toBeNull();
	state.saveError = false;
	rerender(view());
	expect(screen.queryByText(i18n.t("models.modelSaveFailed"))).toBeNull();
});
