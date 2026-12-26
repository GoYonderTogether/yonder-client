// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { expect, test } from "vitest";
import { focusOrigin, useActivityReturn } from "./focus-return.ts";

function Screen() {
	const location = useLocation();
	const returning = useActivityReturn(location, location.pathname === "/ai" ? "primary" : "other");
	return <output>{returning ? "avatar" : focusOrigin(location) ? "child" : "plain"}</output>;
}
const detail = "/ai/other?activity=items&focus=task";
test.each([true, false])(
	"Back returns to the exact opener, including after collapse and reopen, avatar=%s",
	async (avatar) => {
		const from = avatar ? "/ai?lang=zh#chat" : "/ai?activity=items";
		const router = createMemoryRouter([{ path: "*", element: <Screen /> }], { initialEntries: [from] });
		render(<RouterProvider router={router} />);
		const origin = { key: router.state.location.key, conversationId: "primary", itemId: "task", avatar };
		const state = { focusOrigin: origin };
		await act(() => router.navigate(detail, { state }));
		expect(screen.getByText("child")).toBeVisible();
		await act(() => router.navigate("/ai/other?focus=task", { replace: true, state }));
		expect(screen.getByText("child")).toBeVisible();
		await act(() => router.navigate(detail, { replace: true, state }));
		await act(() => router.navigate(-1));
		expect(screen.getByText(avatar ? "avatar" : "plain")).toBeVisible();
		const { pathname, search, hash } = router.state.location;
		expect(pathname + search + hash).toBe(from);
		await act(() => router.navigate(1));
		expect(screen.getByText("child")).toBeVisible();
		await act(() => router.navigate("/ai/other", { replace: true, state }));
		await act(() => router.navigate(-1));
		expect(screen.getByText("plain")).toBeVisible();
		router.dispose();
	},
);
test("a deep link and another conversation cannot restore the avatar", async () => {
	const router = createMemoryRouter([{ path: "*", element: <Screen /> }], { initialEntries: [detail] });
	render(<RouterProvider router={router} />);
	expect(screen.getByText("plain")).toBeVisible();
	const state = {
		focusOrigin: { key: router.state.location.key, conversationId: "primary", itemId: "task", avatar: true },
	};
	await act(() => router.navigate(detail, { state }));
	await act(() => router.navigate(-1));
	expect(screen.getByText("plain")).toBeVisible();
	router.dispose();
});
