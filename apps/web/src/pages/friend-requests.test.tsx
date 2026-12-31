// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { FriendRequest } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ items: [] as unknown[] }));
vi.mock("@yonder/ui-data", () => ({
	usePerson: () => ({ id: "me" }),
	useFriendRequests: () => ({ data: { items: state.items } }),
}));

import { NewFriendsRow, pendingRequestCount } from "./friend-requests.tsx";

const request = (id: string, status: FriendRequest["status"], recipient: string): FriendRequest =>
	({ id, status, sender: { id: "other" }, recipient: { id: recipient } }) as FriendRequest;

test("only pending requests addressed to me count toward the badge", () => {
	const items = [
		request("a", "pending", "me"),
		request("b", "pending", "me"),
		request("c", "pending", "other"),
		request("d", "accepted", "me"),
	];
	expect(pendingRequestCount(items, "me")).toBe(2);
	expect(pendingRequestCount(undefined, "me")).toBe(0);
});

test.each([true, false])("the 新的朋友 row shows the pending count and opens the requests (inline %s)", (inline) => {
	state.items = [request("a", "pending", "me"), request("b", "pending", "me"), request("c", "pending", "me")];
	const open = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<NewFriendsRow inline={inline} selected={false} onOpen={open} />
		</I18nextProvider>,
	);
	const row = screen.getByRole("button", { name: /New friends/ });
	expect(row).toHaveTextContent("3");
	fireEvent.click(row);
	expect(open).toHaveBeenCalledOnce();
});
