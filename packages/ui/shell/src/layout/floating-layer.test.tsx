// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, test } from "vitest";
import { FloatingLayerHost, FloatingLayerProvider, FloatingLayerSlot } from "./floating-layer.tsx";

function Harness({ entries }: { entries: { id: string; priority: number }[] }) {
	const [wide, setWide] = useState(false);
	return (
		<FloatingLayerProvider>
			<button type="button" onClick={() => setWide((value) => !value)}>
				toggle
			</button>
			{entries.map(({ id, priority }) => (
				<FloatingLayerSlot
					key={id}
					id={id}
					priority={priority}
					content={<div data-content={id}>{`expanded ${id}`}</div>}
					collapsed={<span data-dot-inner={id} />}
				/>
			))}
			<FloatingLayerHost wide={wide} bottom="0px" />
		</FloatingLayerProvider>
	);
}

test("only the highest-priority entry is expanded, and dots switch it", async () => {
	render(
		<Harness
			entries={[
				{ id: "task", priority: 2 },
				{ id: "recording", priority: 0 },
				{ id: "call", priority: 1 },
			]}
		/>,
	);
	// Registration runs in effects; let them flush.
	await act(async () => {});
	expect(screen.getByText("expanded recording")).toBeInTheDocument();
	expect(screen.queryByText("expanded call")).not.toBeInTheDocument();
	expect(screen.queryByText("expanded task")).not.toBeInTheDocument();
	// The other two are dots with their ids as the accessible name.
	expect(screen.getByRole("button", { name: "call" })).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "task" })).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "call" }));
	expect(screen.getByText("expanded call")).toBeInTheDocument();
	expect(screen.queryByText("expanded recording")).not.toBeInTheDocument();
});

test("unregistering an entry removes it from the host", async () => {
	const { rerender } = render(<Harness entries={[{ id: "recording", priority: 0 }]} />);
	await act(async () => {});
	expect(screen.getByText("expanded recording")).toBeInTheDocument();
	rerender(<Harness entries={[]} />);
	await act(async () => {});
	expect(screen.queryByText("expanded recording")).not.toBeInTheDocument();
	expect(screen.queryByText("expanded call")).not.toBeInTheDocument();
});

test("the container is anchored top-right wide and bottom-centre narrow", async () => {
	const { container } = render(<Harness entries={[{ id: "recording", priority: 0 }]} />);
	await act(async () => {});
	const host = () => container.querySelector<HTMLElement>("[data-floating-status]");
	expect(host()?.style.bottom).toBe("0px");
	expect(host()?.style.top).toBe("");
	fireEvent.click(screen.getByRole("button", { name: "toggle" }));
	expect(host()?.style.top).toBe("var(--spacing-3)");
	expect(host()?.style.insetInlineEnd).toBe("calc(var(--control-md) + var(--spacing-3) * 2)");
});
