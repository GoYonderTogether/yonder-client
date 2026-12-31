// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { BotName } from "../bots/bot-name.tsx";
import { MemberHeader } from "./member-header.tsx";
import { MemberRow } from "./member-row.tsx";

const localised = (child: React.ReactNode) => <I18nextProvider i18n={createI18n("en")}>{child}</I18nextProvider>;

const chip = { kind: "person" as const, handle: "abcd1234", displayName: "A person", avatarUrl: null };

test("a person's row shows the display name without the public ID", () => {
	render(localised(<MemberRow member={chip} />));
	expect(screen.getByText("A person")).toBeVisible();
	expect(screen.queryByText("@abcd1234")).not.toBeInTheDocument();
});

test("a Bot's row names its owner instead of the handle, in both languages", () => {
	const bot = { ...chip, kind: "bot" as const, displayName: "Helper" };
	const view = render(localised(<MemberRow member={bot} ownerName="The owner" />));
	expect(screen.getByText("The owner's assistant")).toBeVisible();
	view.rerender(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<MemberRow member={bot} ownerName="张三" />
		</I18nextProvider>,
	);
	expect(screen.getByText("张三 的助理")).toBeVisible();
});

test("a Bot without a visible owner never falls back to its ID", () => {
	render(localised(<MemberRow member={{ ...chip, kind: "bot", displayName: "Helper" }} />));
	expect(screen.queryByText("@abcd1234")).not.toBeInTheDocument();
});

test("a row opens only when the caller gives it somewhere to go", async () => {
	const onOpen = vi.fn();
	const view = render(localised(<MemberRow member={chip} onOpen={onOpen} />));
	await userEvent.click(screen.getByRole("button", { name: /A person/ }));
	expect(onOpen).toHaveBeenCalledTimes(1);
	view.rerender(localised(<MemberRow member={chip} />));
	expect(screen.queryByRole("button", { name: /A person/ })).toBeNull();
});

test("the header shows name and bio without ID, and the Bot's owner line is tappable", async () => {
	const onOpenOwner = vi.fn();
	render(
		localised(
			<MemberHeader
				card={{
					kind: "bot",
					handle: "bot12345",
					displayName: "Helper",
					avatarUrl: null,
					bio: "Answers questions",
					owner: { handle: "ownerhandle", displayName: "The owner" },
				}}
				onOpenOwner={onOpenOwner}
			/>,
		),
	);
	expect(screen.getByRole("heading", { name: "Helper AI" })).toBeVisible();
	expect(screen.queryByText("@bot12345")).not.toBeInTheDocument();
	expect(screen.getByText("Answers questions")).toBeVisible();
	await userEvent.click(screen.getByRole("button", { name: "The owner's assistant" }));
	expect(onOpenOwner).toHaveBeenCalledWith("ownerhandle");
});

test("the header has no bio line when there is no bio", () => {
	const { container } = render(localised(<MemberHeader card={{ ...chip, bio: null, owner: null }} />));
	expect(container.querySelectorAll("p")).toHaveLength(0);
});

test("the Bot owner tooltip and accessible name never include their ID", () => {
	const { container, rerender } = render(
		localised(<BotName name="Helper" owner={{ displayName: "A person", handle: "owner-id" }} />),
	);
	const owner = container.querySelector("[data-bot-owner]");
	expect(owner).toHaveTextContent("A person");
	expect(owner).toHaveAttribute("title", "A person");
	expect(owner).not.toHaveTextContent("owner-id");
	rerender(localised(<BotName name="Helper" owner={{ displayName: "", handle: "owner-id" }} />));
	expect(container.querySelector("[data-bot-owner]")).not.toHaveTextContent("owner-id");
});
