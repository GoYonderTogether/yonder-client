// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { ListGroup } from "@yonder/ui-components";
import { createI18n } from "@yonder/ui-i18n";
import { useState } from "react";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { AdvancedModelsRow } from "./model-order.tsx";

function Settings({ submit }: { submit: () => void }) {
	const [expanded, setExpanded] = useState(false);
	return (
		<form onSubmit={submit}>
			<ListGroup>
				<AdvancedModelsRow expanded={expanded} toggle={() => setExpanded(!expanded)} />
			</ListGroup>
		</form>
	);
}

test("the advanced model row follows its owner, is keyboard operable and does not submit a form", async () => {
	const submit = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<Settings submit={submit} />
		</I18nextProvider>,
	);
	const user = userEvent.setup();
	const trigger = screen.getByRole("button", { name: "Advanced", expanded: false });
	expect(screen.getByRole("listitem")).toContainElement(trigger);
	await user.tab();
	expect(trigger).toHaveFocus();
	await user.keyboard("{Enter}");
	expect(trigger).toHaveAttribute("aria-expanded", "true");
	await user.keyboard(" ");
	expect(trigger).toHaveAttribute("aria-expanded", "false");
	expect(submit).not.toHaveBeenCalled();
});
