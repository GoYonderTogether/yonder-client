// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen, within } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
import { BotTabAvatar } from "./unread-badge.tsx";

test("main Bot tab shows actual unread count, muted dot, and no badge after zero", () => {
	const i18n = createI18n("en");
	const tab = (unreadCount: number, muted = false, listening = false, working = false) => (
		<I18nextProvider i18n={i18n}>
			<BotTabAvatar bot={undefined} unreadCount={unreadCount} muted={muted} listening={listening} working={working} />
		</I18nextProvider>
	);
	const view = render(tab(3));
	const badge = () => screen.getByRole("img", { name: /3 unread/ });
	expect(badge()).toHaveTextContent("3");
	expect(within(badge()).queryByText(/unread/)).toBeNull();
	view.rerender(tab(3, false, false, true));
	expect(view.container.querySelector("[data-bot-tab-state=working]")).toContainElement(badge());
	view.rerender(tab(3, true, true, true));
	expect(view.container.querySelector("[data-bot-tab-state=listening]")).toContainElement(badge());
	expect(within(badge()).getByText(/3 unread/)).toHaveClass("sr-only");
	view.rerender(tab(0));
	expect(view.container.querySelector("[data-bot-tab-state=idle]")).toBeInTheDocument();
	expect(screen.queryByRole("img", { name: /unread/ })).not.toBeInTheDocument();
});

test("the dock restyles only the classic face, preserving a picked colour or uploaded picture", () => {
	const tab = (avatarUrl?: string, avatarColor?: string) => (
		<BotTabAvatar
			bot={{ displayName: "Bot", avatarUrl: avatarUrl ?? null, avatarColor: avatarColor ?? null }}
			unreadCount={0}
			listening={false}
			working={false}
		/>
	);
	const view = render(tab());
	const portrait = () => view.container.querySelector(".bot-tab-avatar");
	expect(portrait()).toHaveClass("bot-tab-classic");
	view.rerender(tab(undefined, "3"));
	expect(portrait()).not.toHaveClass("bot-tab-classic");
	view.rerender(tab("/files/avatars/id/83b642d9c7a14146.png", "3"));
	expect(portrait()).toHaveClass("bot-tab-classic");
	view.rerender(tab("/custom.png"));
	expect(portrait()).not.toHaveClass("bot-tab-classic");
	expect(portrait()?.querySelector("img")).toHaveAttribute("src", "/custom.png");
});
