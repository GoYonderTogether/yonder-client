// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { ShellProvider } from "@yonder/ui-shell";
import { useState } from "react";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { ModelPickerDialog } from "./provider-model-picker-dialog.tsx";
import { type ModelSlot, saveMetadata, slotsFromProvider } from "./provider-model-slots.ts";
import { ProviderModelSlots } from "./provider-model-slots.tsx";

const zh = createI18n("zh-CN");
const initial: ModelSlot[] = [
	{ key: "one", id: "m1", name: "First", contextLength: "4096", maxOutput: "", efforts: ["medium"], note: "" },
	{ key: "two", id: "m2", name: "Second", contextLength: "8K", maxOutput: "4K", efforts: [], note: "" },
];

function TestSlots({
	onTest = () => {},
	available = [],
	result,
}: {
	onTest?: (slot: ModelSlot) => void;
	available?: string[];
	result?: { ok: boolean; message: string };
}) {
	const [slots, setSlots] = useState(initial);
	return (
		<>
			<ProviderModelSlots
				slots={slots}
				available={available}
				dirty={slots !== initial}
				disabled={false}
				errorOf={(id) => (id === "one" ? result : undefined)}
				onChange={setSlots}
				onTest={onTest}
				testing={null}
				onFetch={() => {}}
				onOpenPicker={() => {}}
				fetching={false}
				canFetch
			/>
			<output aria-label="metadata">{JSON.stringify(saveMetadata(slots))}</output>
		</>
	);
}

test.each(["en", "zh-CN"] as const)("%s effort codes stay scoped to each row and save unchanged", async (locale) => {
	const i18n = createI18n(locale);
	const label = i18n.t("models.slotEfforts");
	const noteLabel = i18n.t("models.slotNote");
	render(
		<I18nextProvider i18n={i18n}>
			<TestSlots />
		</I18nextProvider>,
	);
	for (const detail of screen.getAllByRole("button", { name: i18n.t("models.advanced") })) fireEvent.click(detail);
	const [first, second] = screen.getAllByRole("button", { name: label });
	if (!first || !second) throw new Error("Two model slots expected");
	expect(first).toHaveTextContent("medium");
	fireEvent.keyDown(first, { key: "ArrowDown" });
	const menu = screen.getByRole("menu", { name: label });
	const option = (level: string) => within(menu).getByRole("menuitemcheckbox", { name: level });
	expect(
		within(menu)
			.getAllByRole("menuitemcheckbox")
			.map((item) => item.textContent),
	).toEqual(["off", "low", "medium", "high", "max"]);
	expect(option("off")).toHaveFocus();
	fireEvent.keyDown(option("off"), { key: "ArrowDown" });
	await waitFor(() => expect(option("low")).toHaveFocus());
	fireEvent.click(option("low"));
	fireEvent.click(option("max"));
	expect(option("low")).toHaveAttribute("aria-checked", "true");
	expect(option("max")).toHaveAttribute("aria-checked", "true");
	expect(first).toHaveAttribute("aria-expanded", "true");
	expect(second).not.toHaveTextContent("low");
	const metadata = () => JSON.parse(screen.getByLabelText("metadata").textContent ?? "{}");
	expect(metadata()).toEqual({
		m1: { name: "First", contextLength: 4096, efforts: ["low", "medium", "max"] },
		m2: { name: "Second", contextLength: 8000, maxOutput: 4000 },
	});
	const noteField = screen.getAllByLabelText(noteLabel)[0];
	if (!noteField) throw new Error("A model note field expected");
	fireEvent.change(noteField, { target: { value: "Fast for UI work" } });
	expect(metadata().m1).toMatchObject({ note: "Fast for UI work" });
	// Nothing was stored, so an emptied box says nothing: the save leaves the model's note alone.
	fireEvent.change(noteField, { target: { value: "" } });
	expect(metadata().m1).not.toHaveProperty("note");
	for (const level of ["low", "medium", "max"]) fireEvent.click(option(level));
	expect(metadata().m1).toEqual({ name: "First", contextLength: 4096 });
	fireEvent.keyDown(option("low"), { key: "Escape" });
	await waitFor(() => expect(first).toHaveFocus());
	expect(screen.queryByRole("menu")).toBeNull();
	fireEvent.keyDown(second, { key: "ArrowDown" });
	await screen.findByRole("menu", { name: label });
	fireEvent.pointerDown(document.body);
	await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
});

test("a model the owner turned off keeps its row with the switch off, and the save leaves it out", () => {
	const slots = slotsFromProvider(["opus", "sonnet"], { sonnet: { name: "Sonnet" } }, undefined, ["haiku"]);
	expect(slots.map((slot) => slot.id)).toEqual(["opus", "sonnet", "haiku"]);
	expect(slots.map((slot) => slot.enabled !== false)).toEqual([true, true, false]);
	// The row is drawn with its own switch, so it can be turned back on without re-adding the model.
	render(
		<I18nextProvider i18n={zh}>
			<ProviderModelSlots
				slots={slots}
				available={[]}
				dirty={false}
				disabled={false}
				errorOf={() => undefined}
				onChange={() => {}}
				onTest={() => {}}
				testing={null}
				onFetch={() => {}}
				onOpenPicker={() => {}}
				fetching={false}
				canFetch
			/>
		</I18nextProvider>,
	);
	const switches = screen.getAllByRole("switch");
	expect(switches).toHaveLength(3);
	expect(switches.map((item) => (item as HTMLInputElement).checked)).toEqual([true, true, false]);
	expect(screen.getByRole("switch", { name: zh.t("models.slotEnabled", { name: "haiku" }) })).not.toBeChecked();
});

test("the test button explains unsaved edits and keeps accepting clicks", () => {
	const onTest = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<TestSlots onTest={onTest} />
		</I18nextProvider>,
	);
	const row = within(screen.getByRole("group", { name: "First" }));
	fireEvent.click(row.getByRole("button", { name: "Advanced" }));
	const probe = row.getByRole("button", { name: "Test" });
	expect(probe).not.toHaveAttribute("title");
	fireEvent.click(row.getByRole("switch"));
	expect(probe).toHaveAttribute("title", "Save your changes before testing.");
	fireEvent.click(probe);
	expect(onTest).toHaveBeenCalledOnce();
});

test("a collapsed row shows only the id, switch and disclosure, preserving every advanced edit", () => {
	const onTest = vi.fn();
	render(
		<I18nextProvider i18n={zh}>
			<TestSlots onTest={onTest} available={["discovered"]} />
		</I18nextProvider>,
	);
	const row = within(screen.getByRole("group", { name: "First" }));
	const request = row.getByRole("textbox", { name: zh.t("models.slotModelId") });
	expect(row.getAllByRole("switch")).toHaveLength(1);
	expect(row.getAllByRole("textbox")).toHaveLength(1);
	const toggle = row.getByRole("button", { name: zh.t("models.advanced") });
	expect(toggle).toHaveAttribute("aria-expanded", "false");
	expect(row.getAllByRole("button")).toEqual([toggle]);
	fireEvent.change(request, { target: { value: "" } });
	fireEvent.click(toggle);
	expect(row.getByRole("button", { name: zh.t("models.testSlot") })).toBeDisabled();
	fireEvent.change(request, { target: { value: "custom-id" } });
	fireEvent.click(row.getByRole("switch"));
	expect(toggle).toHaveAttribute("aria-expanded", "true");
	fireEvent.change(row.getByLabelText(zh.t("models.slotNote")), { target: { value: "For coding" } });
	fireEvent.click(toggle);
	expect(row.getAllByRole("textbox")).toHaveLength(1);
	fireEvent.click(toggle);
	fireEvent.click(row.getByRole("button", { name: zh.t("models.testSlot") }));
	expect(onTest).toHaveBeenCalledWith(
		expect.objectContaining({ id: "custom-id", enabled: false, note: "For coding", efforts: ["medium"] }),
	);
	expect(row.getByLabelText(zh.t("models.slotNote"))).toHaveValue("For coding");
	fireEvent.click(row.getByRole("button", { name: zh.t("models.removeSlot") }));
	expect(screen.getByRole("textbox", { name: zh.t("models.slotModelId") })).toHaveValue("m2");
});

test.each([
	[true, "status", "Success · m1 · 213 ms"],
	[false, "alert", "Device offline"],
] as const)("a probe with ok=%s keeps its result visible after folding", (ok, role, message) => {
	render(
		<I18nextProvider i18n={zh}>
			<TestSlots result={{ ok, message }} />
		</I18nextProvider>,
	);
	const row = within(screen.getByRole("group", { name: "First" }));
	const toggle = row.getByRole("button", { name: zh.t("models.advanced") });
	fireEvent.click(toggle);
	expect(row.getByRole(role)).toHaveTextContent(message);
	fireEvent.click(toggle);
	expect(row.getByRole(role)).toBeVisible();
	expect(within(screen.getByRole("group", { name: "Second" })).queryByRole(role)).toBeNull();
});

test("the mobile picker lets a click on either the model ID or its details select a slot", () => {
	const onApply = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ShellProvider value={{ mode: "mobile", left: null, meOpen: true }}>
				<ModelPickerDialog
					open
					onClose={() => {}}
					onApply={onApply}
					available={["fixture-model"]}
					metadata={{ "fixture-model": { contextLength: 4096 } }}
					slots={[]}
				/>
			</ShellProvider>
		</I18nextProvider>,
	);
	const dialog = within(screen.getByRole("dialog"));
	expect(dialog.getByRole("button", { name: "Back" })).toBeVisible();
	const choice = dialog.getByRole("checkbox", { name: "fixture-model" });
	expect(choice).not.toBeChecked();
	fireEvent.click(dialog.getByText("fixture-model"));
	expect(choice).toBeChecked();
	fireEvent.click(dialog.getByText("4K"));
	expect(choice).not.toBeChecked();
	fireEvent.click(choice);
	fireEvent.click(dialog.getByRole("button", { name: "Apply" }));
	expect(onApply).toHaveBeenCalledWith([expect.objectContaining({ id: "fixture-model", contextLength: "4096" })]);
});

test("filtering selected models keeps manual slots and bulk edits scoped to matching rows", () => {
	const onApply = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<ShellProvider value={{ mode: "wide", left: null, meOpen: true }}>
				<ModelPickerDialog
					open
					onClose={() => {}}
					onApply={onApply}
					available={["m2", "m3"]}
					metadata={{}}
					slots={initial}
				/>
			</ShellProvider>
		</I18nextProvider>,
	);
	const dialog = within(screen.getByRole("dialog"));
	const rows = within(dialog.getByRole("list"));
	const manual = rows.getByRole("checkbox", { name: "m1" });
	expect(manual).toHaveAccessibleDescription("Not in the provider's list");
	expect(rows.getByRole("checkbox", { name: "m2" })).not.toHaveAccessibleDescription();
	fireEvent.click(dialog.getByRole("checkbox", { name: "Selected only" }));
	expect(rows.queryByRole("checkbox", { name: "m3" })).toBeNull();
	fireEvent.change(dialog.getByRole("searchbox"), { target: { value: "m2" } });
	fireEvent.click(dialog.getByRole("button", { name: "Select none" }));
	expect(dialog.getByRole("status")).toHaveTextContent("1 of 3 selected");
	fireEvent.click(dialog.getByRole("button", { name: "Apply" }));
	expect(onApply).toHaveBeenCalledWith([initial[0]]);
});
