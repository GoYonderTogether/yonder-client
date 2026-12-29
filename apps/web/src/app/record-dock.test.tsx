// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { RecordDockButton, RecordDockProvider, useRecordDock, useRegisterRecordComposer } from "./record-dock.tsx";

function Root({ open }: { open: (() => void) | undefined }) {
	const docked = useRegisterRecordComposer(open);
	return open && !docked ? (
		<button type="button" onClick={open}>
			Page fallback
		</button>
	) : null;
}

function Scene({ enabled, open }: { enabled: boolean; open: (() => void) | undefined }) {
	const dock = useRecordDock(enabled);
	return (
		<RecordDockProvider register={dock.register}>
			<Root open={open} />
			{dock.action && <RecordDockButton open={dock.action} />}
		</RecordDockProvider>
	);
}

test("the record dock renders only the standalone record button while enabled and falls back otherwise", () => {
	const open = vi.fn();
	const i18n = createI18n("en");
	const view = render(
		<I18nextProvider i18n={i18n}>
			<Scene enabled open={open} />
		</I18nextProvider>,
	);
	expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
	expect(screen.queryByText("Page fallback")).not.toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "New" }));
	expect(open.mock.calls).toEqual([[]]);

	const next = vi.fn();
	view.rerender(
		<I18nextProvider i18n={i18n}>
			<Scene enabled open={next} />
		</I18nextProvider>,
	);
	fireEvent.click(screen.getByRole("button", { name: "New" }));
	expect(next.mock.calls).toEqual([[]]);
	expect(open).toHaveBeenCalledOnce();

	view.rerender(
		<I18nextProvider i18n={i18n}>
			<Scene enabled open={undefined} />
		</I18nextProvider>,
	);
	expect(screen.queryByRole("button", { name: "New" })).not.toBeInTheDocument();
	expect(screen.queryByText("Page fallback")).not.toBeInTheDocument();

	view.rerender(
		<I18nextProvider i18n={i18n}>
			<Scene enabled={false} open={open} />
		</I18nextProvider>,
	);
	expect(screen.queryByRole("button", { name: "New" })).not.toBeInTheDocument();
	expect(screen.getByText("Page fallback")).toBeVisible();
});
