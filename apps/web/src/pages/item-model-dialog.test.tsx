// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { ItemDetail } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	save: vi.fn(),
	choice: null as string | null,
}));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useProviders: () => ({
		data: {
			platformModels: [{ id: "mdl_standard", name: "标准", enabled: true, isDefault: true }],
			items: [],
		},
	}),
	useTaskSessionModel: () => ({ data: { choice: state.choice }, isError: false }),
	useTaskSessionModelActions: () => ({ save: { mutate: state.save, isPending: false } }),
}));
vi.mock("@yonder/ui-shell", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-shell")>()),
	useShellChrome: () => ({ mode: "wide", desktop: true }),
}));

import { ItemModelDialog } from "./item-model-dialog.tsx";

const item = { id: "cnv_task", title: "Weekly report" } as unknown as ItemDetail;

test("a task session follows its Bot until it picks, and following again clears the choice", async () => {
	state.save.mockReset();
	state.choice = null;
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ItemModelDialog item={item} onClose={vi.fn()} />
		</I18nextProvider>,
	);
	expect(screen.getByRole("radio", { name: "Follow the Bot and scene" })).toBeChecked();
	state.save.mockImplementation((_choice: string | null, { onSuccess }: { onSuccess: () => void }) => onSuccess());
	await userEvent.click(screen.getByRole("radio", { name: "标准" }));
	expect(state.save).toHaveBeenCalledWith("mdl_standard", expect.anything());
	expect(await screen.findByText("Saved")).toBeVisible();
});

test("choosing 「follow」 saves a null choice", async () => {
	state.save.mockReset();
	state.save.mockImplementation((_choice: string | null, { onSuccess }: { onSuccess: () => void }) => onSuccess());
	state.choice = "mdl_standard";
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ItemModelDialog item={item} onClose={vi.fn()} />
		</I18nextProvider>,
	);
	await userEvent.click(screen.getByRole("radio", { name: "Follow the Bot and scene" }));
	expect(state.save).toHaveBeenCalledWith(null, expect.anything());
});

test("a session that already has its own model checks that row", () => {
	state.choice = "mdl_standard";
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ItemModelDialog item={item} onClose={vi.fn()} />
		</I18nextProvider>,
	);
	expect(screen.getByRole("radio", { name: "标准" })).toBeChecked();
	expect(screen.getByRole("radio", { name: "Follow the Bot and scene" })).not.toBeChecked();
});
