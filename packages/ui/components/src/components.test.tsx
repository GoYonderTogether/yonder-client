// @vitest-environment jsdom
/**
 * Layer two's primitives: the states a unit test can hold — the avatar's fallback, the button's
 * loading state, and the empty state's structure.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { botBubblePath } from "@yonder/chat-model";
import {
	AppIcon,
	Avatar,
	BOT_FACE_IDS,
	Button,
	botFaceFor,
	EmptyState,
	ListGroup,
	ListOption,
	ListRow,
	ListSwitch,
	ListValue,
	Logo,
} from "@yonder/ui-components";
import { describe, expect, test, vi } from "vitest";

describe("Avatar", () => {
	test("shows the first character of the name when there is no image", () => {
		render(<Avatar name="Aster" />);
		expect(screen.getByText("A")).toBeInTheDocument();
	});

	test("keeps the initial while an avatar is pending or fails, and shows a loaded replacement", () => {
		const { container, rerender } = render(<Avatar name="Aster" src="https://example.test/a.png?v=abc" />);
		const image = container.querySelector("img");
		if (!image) throw new Error("Expected an avatar image");
		expect(image.getAttribute("src")).toBe("https://example.test/a.png?v=abc");
		// The name is the accessible label on the surrounding control, not on the image itself.
		expect(image.getAttribute("alt")).toBe("");
		expect(screen.getByText("A")).toBeInTheDocument();
		expect(image).toHaveClass("opacity-0");
		fireEvent.error(image);
		expect(screen.getByText("A")).toBeInTheDocument();
		expect(container.querySelector("img")).toBe(image);

		rerender(<Avatar name="Aster" src="https://example.test/a.png?v=def" />);
		const replacement = container.querySelector("img");
		if (!replacement) throw new Error("Expected a replacement avatar image");
		expect(replacement).toHaveAttribute("src", "https://example.test/a.png?v=def");
		expect(screen.getByText("A")).toBeInTheDocument();
		fireEvent.load(replacement);
		expect(screen.queryByText("A")).not.toBeInTheDocument();
		expect(replacement).not.toHaveClass("opacity-0");
	});

	test("shows the Bot face instead of an initial for a Bot without an image", () => {
		const { container } = render(<Avatar name="Aster" kind="bot" size={48} />);
		expect(container.firstChild).toHaveAttribute("data-compact-portrait");
		expect(container.querySelector("[data-bot-face='1']")).toHaveAttribute("aria-hidden", "true");
		expect(container.querySelector("[data-bot-shell]")).toHaveAttribute("d", botBubblePath);
		expect(container.querySelectorAll("[data-bot-face] g path")).toHaveLength(2);
		expect(screen.queryByText("A")).not.toBeInTheDocument();
	});

	test("recognises a previously saved classic instead of loading its old square or tint", () => {
		const { container } = render(
			<Avatar name="Bot" kind="bot" color="2" src="/files/avatars/id/9cc9461519bfa928.png" />,
		);
		expect(container.querySelector("img")).toBeNull();
		expect(container.querySelector("[data-bot-shell]")).toHaveAttribute("fill", "var(--color-avatar-bot-bg)");
	});

	test("only animates the current conversation’s default Bot", () => {
		const { container, rerender } = render(<Avatar name="Aster" kind="bot" presence="idle" />);
		expect(container.firstChild).toHaveAttribute("data-bot-presence", "idle");
		expect(container.firstChild).not.toHaveAttribute("data-compact-portrait");
		rerender(<Avatar name="Aster" kind="bot" presence="working" />);
		expect(container.firstChild).toHaveAttribute("data-bot-presence", "working");
		for (const avatar of [
			<Avatar key="list" name="Aster" kind="bot" />,
			<Avatar key="other" name="Aster" kind="bot" presence="idle" face={2} />,
			<Avatar key="photo" name="Aster" kind="bot" presence="working" src="/photo.jpg" />,
			<Avatar key="person" name="Aster" presence="idle" />,
		]) {
			rerender(avatar);
			expect(container.firstChild).not.toHaveAttribute("data-bot-presence");
		}
	});

	test("draws the face a Bot asks for, and the same key always picks the same face", () => {
		const { container } = render(<Avatar name="Aster" kind="bot" face={4} />);
		expect(container.querySelector("[data-bot-face='4']")).toBeInTheDocument();
		expect(botFaceFor("bot-123")).toBe(botFaceFor("bot-123"));
		expect(BOT_FACE_IDS).toContain(botFaceFor("another"));
	});

	test("keeps a Bot's supplied image", () => {
		const { container } = render(<Avatar name="Aster" kind="bot" src="https://example.test/bot.png" />);
		const image = container.querySelector("img");
		if (!image) throw new Error("Expected a Bot avatar image");
		expect(image).toHaveAttribute("src", "https://example.test/bot.png");
		expect(container.firstChild).not.toHaveAttribute("data-compact-portrait");
		expect(container.querySelector("[data-bot-face]")).toBeInTheDocument();
		fireEvent.load(image);
		expect(container.querySelector("svg")).not.toBeInTheDocument();
	});

	test("a name with no characters falls back to a question mark", () => {
		render(<Avatar name="   " />);
		expect(screen.getByText("?")).toBeInTheDocument();
	});
});

test("the Yonder app tile shows the default bubble and is decorative unless titled", () => {
	const { rerender } = render(<AppIcon size={18} title="Yonder" />);
	const tile = screen.getByRole("img", { name: "Yonder" });
	expect(tile.querySelector("[data-bot-face='1'] [data-bot-shell]")).toHaveAttribute("d", botBubblePath);
	expect(tile.querySelectorAll("[data-bot-eyes] path")).toHaveLength(2);
	rerender(<AppIcon size={18} />);
	expect(screen.queryByRole("img")).not.toBeInTheDocument();
});

describe("Logo", () => {
	test("the wordmark and the large logo share the Bot silhouette with independent eye cutouts", () => {
		const { container } = render(
			<>
				<Logo size={24} fit="text" />
				<Logo size={64} />
			</>,
		);
		const marks = container.querySelectorAll("svg");
		expect(marks).toHaveLength(2);
		for (const mark of marks) {
			expect(mark.querySelector("path[mask]")).toHaveAttribute("d", botBubblePath);
			expect(mark.querySelector("path[mask]")).toHaveAttribute("mask", `url(#${mark.querySelector("mask")?.id})`);
		}
		expect(marks[0]?.querySelector("mask")?.id).not.toBe(marks[1]?.querySelector("mask")?.id);
	});

	test("is decorative by default", () => {
		const { container } = render(<Logo size={32} />);
		expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
		expect(container.querySelector("svg")).toHaveAttribute("width", "32");
	});

	test("is labelled when given a title", () => {
		render(<Logo size={32} title="Product logo" />);
		expect(screen.getByRole("img", { name: "Product logo" })).not.toHaveAttribute("aria-hidden");
	});
});

describe("Button", () => {
	test("uses the themed destructive colour for hover and press", () => {
		render(<Button variant="destructive">Delete</Button>);
		const button = screen.getByRole("button", { name: "Delete" });
		expect(button).toHaveClass(
			"enabled:cursor-pointer",
			"disabled:cursor-not-allowed",
			"enabled:hover:bg-[var(--color-danger-hover)]",
			"enabled:active:bg-[var(--color-danger-hover)]",
		);
		expect(button.className).not.toContain("brightness-90");
	});

	test("is disabled and busy while loading", () => {
		render(<Button loading>Save</Button>);
		const button = screen.getByRole("button", { name: /Save/ });
		expect(button).toBeDisabled();
		expect(button).toHaveAttribute("aria-busy", "true");
	});

	test("keeps its label while loading, so the width does not jump", () => {
		const { container } = render(<Button loading>Save</Button>);
		// The spinner and the label: the label stays in the layout rather than being replaced.
		expect(container.querySelectorAll("span")).toHaveLength(2);
	});
});

describe("List controls", () => {
	test("the group owns solid rules across custom, static and actionable rows", () => {
		const view = render(
			<ListGroup>
				<ListValue title={<span>Legacy</span>} value="Online" endAction={<Button>More</Button>} />
				<li>Custom</li>
				<ListRow title="Provider" endAction={<Button>Actions</Button>} selected />
			</ListGroup>,
		);
		const group = screen.getByRole("list");
		expect(group).toHaveClass(
			"[&>li:not(:last-child)]:border-solid",
			"[&>li:not(:last-child)]:border-[var(--color-border-subtle)]",
		);
		expect(screen.getByText("Legacy").closest("button")).toBeNull();
		expect(screen.getByText("Legacy").closest("li")).toContainElement(screen.getByRole("button", { name: "More" }));
		const edit = screen.getByRole("button", { name: "Provider" });
		expect(edit).toHaveAttribute("aria-current", "true");
		expect(edit.parentElement).toBe(screen.getByRole("button", { name: "Actions" }).parentElement);
		expect(edit.parentElement?.className).not.toContain("!");
		view.rerender(
			<ListGroup separate>
				<ListRow title="Provider" />
			</ListGroup>,
		);
		expect(group).toHaveAttribute("data-list-separate");
		expect(group).not.toHaveClass("[&>li:not(:last-child)]:border-solid");
	});

	test("the whole row stays highlighted over its end action, but only the primary button presses it", () => {
		render(
			<ul>
				<ListRow title="Provider" endAction={<Button>More</Button>} />
			</ul>,
		);
		const row = screen.getByRole("listitem");
		expect(row).toHaveClass(
			"has-[[data-list-row]:enabled]:hover:bg-[var(--color-bg-hover)]",
			"has-[[data-list-row]:enabled:active]:bg-[var(--color-bg-active)]",
		);
		expect(row.querySelector("[data-list-row]:enabled")).toBe(screen.getByRole("button", { name: "Provider" }));
		expect(screen.getByRole("button", { name: "More" })).not.toHaveAttribute("data-list-row");
	});

	test("enabled rows show pointer and press feedback", () => {
		render(
			<ul>
				<ListRow title="Account" />
				<ListSwitch title="Messages" checked onChange={vi.fn()} />
				<ListOption title="All" name="filter" value="all" checked onSelect={vi.fn()} />
			</ul>,
		);
		expect(screen.getByRole("button", { name: "Account" })).toHaveClass(
			"enabled:cursor-pointer",
			"disabled:cursor-default",
			"enabled:hover:bg-[var(--color-bg-hover)]",
			"enabled:active:bg-[var(--color-bg-active)]",
		);
		for (const role of ["switch", "radio"]) {
			const input = screen.getByRole(role);
			expect(input).toHaveClass("cursor-pointer");
			expect(input.closest("label")).toHaveClass(
				"cursor-pointer",
				"hover:bg-[var(--color-bg-hover)]",
				"active:bg-[var(--color-bg-active)]",
			);
		}
	});

	test("disabled options and busy switches suppress row hover and press feedback", () => {
		render(
			<ul>
				<ListOption title="All" name="filter" value="all" checked onSelect={vi.fn()} disabled />
				<ListSwitch title="Messages" checked onChange={vi.fn()} busy />
			</ul>,
		);
		for (const role of ["switch", "radio"]) {
			const input = screen.getByRole(role);
			expect(input).toBeDisabled();
			const row = input.closest("label");
			expect(row).toHaveClass("cursor-default");
			expect(row).not.toHaveClass("hover:bg-[var(--color-bg-hover)]");
			expect(row).not.toHaveClass("active:bg-[var(--color-bg-active)]");
		}
		expect(screen.getByRole("radio")).not.toHaveClass("cursor-pointer");
	});
});

describe("EmptyState", () => {
	test("always has a title and an optional sentence", () => {
		render(<EmptyState title="No tasks yet" body="When you ask the Bot to do something, it appears here." />);
		expect(screen.getByRole("heading", { name: "No tasks yet" })).toBeInTheDocument();
		expect(screen.getByText(/When you ask the Bot/)).toBeInTheDocument();
	});
});
