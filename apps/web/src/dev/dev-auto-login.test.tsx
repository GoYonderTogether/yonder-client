// @vitest-environment jsdom
import { act, render, waitFor } from "@testing-library/react";
import { useSessionStore } from "@yonder/ui-data";
import { StrictMode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DevAutoLogin } from "./dev-auto-login.tsx";

const data = vi.hoisted(() => ({ client: { baseUrl: "" }, startSession: vi.fn(), realtime: { connect: vi.fn() } }));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useData: () => data,
}));
vi.mock("../lib/keychain.ts", () => ({ isTauri: () => false }));

function open(next: string) {
	const router = createMemoryRouter([{ path: "*", element: <DevAutoLogin /> }], {
		initialEntries: [`/sign-in?next=${encodeURIComponent(next)}`],
	});
	render(
		<StrictMode>
			<RouterProvider router={router} />
		</StrictMode>,
	);
	return router;
}
beforeEach(() => {
	useSessionStore.setState({ booting: false, status: "signed-out" });
	data.startSession.mockImplementation(async () => useSessionStore.setState({ status: "signed-in" }));
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) =>
			Response.json(
				url.endsWith("/accounts")
					? { accounts: [{ accountId: "dev", displayName: "Test" }] }
					: { accessToken: "fixture" },
			),
		),
	);
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.clearAllMocks();
	sessionStorage.clear();
	useSessionStore.setState(useSessionStore.getInitialState(), true);
});

test.each([
	["/me/connectors?from=dev#apps", "/me/connectors?from=dev#apps"],
	["//outside.invalid", "/ai"],
	["/\\outside.invalid", "/ai"],
])("StrictMode consumes a single dev login and restores %s safely", async (next, target) => {
	const router = open(next);
	await waitFor(() => expect(router.state.location.pathname).not.toBe("/sign-in"));
	const { pathname, search, hash } = router.state.location;
	expect(pathname + search + hash).toBe(target);
	expect(data.startSession).toHaveBeenCalledOnce();
	expect(data.realtime.connect).toHaveBeenCalledOnce();
	expect(fetch).toHaveBeenCalledTimes(2);
	await act(async () => useSessionStore.setState({ status: "signed-out" }));
	expect(data.startSession).toHaveBeenCalledOnce();
	expect(fetch).toHaveBeenCalledTimes(2);
	router.dispose();
});
test("explicitly skipped dev login leaves sign-in under user control", () => {
	sessionStorage.setItem("yonder.dev.skipAutoLogin", "1");
	const router = open("/me/connectors");
	expect(fetch).not.toHaveBeenCalled();
	expect(router.state.location.pathname).toBe("/sign-in");
	router.dispose();
});
