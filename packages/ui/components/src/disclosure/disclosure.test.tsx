// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { InlineCard } from "../card/card.tsx";
import { ListGroup } from "../list/list.tsx";
import { Disclosure } from "./disclosure.tsx";

function Example({ variant, submit }: { variant: "inline" | "list" | "icon"; submit: () => void }) {
	const [expanded, setExpanded] = useState(false);
	const trigger = (
		<Disclosure
			variant={variant}
			controls="panel"
			label="Advanced"
			summary="Cloud"
			expanded={expanded}
			onToggle={() => setExpanded(!expanded)}
		/>
	);
	return (
		<form onSubmit={submit}>
			{variant === "list" ? <ListGroup>{trigger}</ListGroup> : <InlineCard aria-label="Settings">{trigger}</InlineCard>}
			{expanded && <div id="panel">Options</div>}
		</form>
	);
}

test.each(["inline", "list", "icon"] as const)(
	"the %s disclosure retains focus and never submits its parent form",
	async (variant) => {
		const user = userEvent.setup();
		const submit = vi.fn();
		render(<Example variant={variant} submit={submit} />);
		const button = screen.getByRole("button", { name: "Advanced", expanded: false });
		expect(button).not.toHaveAttribute("aria-controls");
		if (variant === "list") expect(button.closest("li")?.parentElement).toBe(screen.getByRole("list"));
		if (variant === "inline") {
			expect(button).toHaveClass(
				"text-[var(--color-text-primary)]",
				"hover:bg-[var(--color-bg-hover)]",
				"active:bg-[var(--color-bg-active)]",
			);
			expect(button.className).not.toMatch(/(hover|active):text-/);
			expect(screen.getByRole("region", { name: "Settings" })).toHaveClass("px-[var(--spacing-4)]", "divide-y");
			expect(screen.getByText("Cloud")).toBeVisible();
		}
		await user.tab();
		await user.keyboard("{Enter}");
		expect(button).toHaveAttribute("aria-expanded", "true");
		expect(button).toHaveAttribute("aria-controls", screen.getByText("Options").id);
		expect(screen.queryByText("Cloud")).toBeNull();
		expect(button).toHaveFocus();
		await user.keyboard(" ");
		expect(button).toHaveAttribute("aria-expanded", "false");
		expect(screen.queryByText("Options")).toBeNull();
		expect(submit).not.toHaveBeenCalled();
	},
);
