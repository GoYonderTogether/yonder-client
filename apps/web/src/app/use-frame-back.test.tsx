// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test } from "vitest";
import { useFrameBack } from "./use-frame-back.ts";
import { usePageNavigation } from "./use-page-navigation.ts";
import { usePhoneTabs } from "./use-phone-tabs.ts";

function Frame() {
	const navigation = usePageNavigation("/tasks/1");
	const tabs = usePhoneTabs(navigation, true, false);
	const back = useFrameBack({ navigation, tabs, tab: "tasks", tabLocation: "/tasks/1", splitMe: false, search: "" });
	return (
		<button type="button" onClick={back}>
			Back
		</button>
	);
}

test.each([true, false])(
	"task Back honors the activity entry without a local navigation trail: %s",
	(fromBotActivity) => {
		const router = createMemoryRouter([{ path: "*", element: <Frame /> }], {
			initialEntries: [
				"/ai/other?focus=old#anchor",
				{ pathname: "/tasks/1", state: fromBotActivity ? { fromBotActivity } : null },
			],
		});
		render(<RouterProvider router={router} />);
		fireEvent.click(screen.getByRole("button"));
		const { pathname, search, hash } = router.state.location;
		expect(pathname + search + hash).toBe(fromBotActivity ? "/ai/other?focus=old#anchor" : "/tasks");
		router.dispose();
	},
);

test.each(["/tasks/1?filter=active#sources", "/me"])("connector Back returns to its entry %s", async (source) => {
	const router = createMemoryRouter([{ path: "*", element: <Frame /> }], { initialEntries: [source] });
	render(<RouterProvider router={router} />);
	await act(async () => {
		await router.navigate("/me/connectors", { state: { tabLocation: "/tasks/1" } });
	});
	fireEvent.click(screen.getByRole("button"));
	const { pathname, search, hash } = router.state.location;
	expect(pathname + search + hash).toBe(source);
	router.dispose();
});

test("connector Back honors task sources after the local navigation trail is lost", () => {
	const router = createMemoryRouter([{ path: "*", element: <Frame /> }], {
		initialEntries: ["/tasks?tab=watch", { pathname: "/me/connectors", state: { fromTaskSources: true } }],
	});
	render(<RouterProvider router={router} />);
	fireEvent.click(screen.getByRole("button"));
	expect(router.state.location.pathname + router.state.location.search).toBe("/tasks?tab=watch");
	router.dispose();
});

test("Back from connector devices pops the real directory entry, preserving its task source across a remount", () => {
	const router = createMemoryRouter([{ path: "*", element: <Frame /> }], {
		initialEntries: [
			"/tasks?tab=watch",
			{ pathname: "/me/connectors", state: { fromTaskSources: true } },
			{ pathname: "/me/connectors/devices", state: { fromConnectorPage: true } },
		],
	});
	render(<RouterProvider router={router} />);
	fireEvent.click(screen.getByRole("button"));
	expect(router.state.historyAction).toBe("POP");
	expect(router.state.location.state).toEqual({ fromTaskSources: true });
	fireEvent.click(screen.getByRole("button"));
	expect(router.state.location.pathname + router.state.location.search).toBe("/tasks?tab=watch");
	router.dispose();
});

test.each(["/me/devices/welcome", "/me/connectors/devices"])("Back from %s returns to My devices", (path) => {
	const router = createMemoryRouter([{ path: "*", element: <Frame /> }], {
		initialEntries: [
			"/me/devices",
			{ pathname: path, state: { deviceOrigin: "/me/devices", connectorDeviceId: "dev_a" } },
		],
	});
	render(<RouterProvider router={router} />);
	fireEvent.click(screen.getByRole("button"));
	expect(router.state.location.pathname).toBe("/me/devices");
	router.dispose();
});

test.each(["/ai", "/ai/other?focus=old#anchor", "/tasks?filter=active", "/tasks/scheduled?source=legacy"])(
	"task Back pops to the exact card or watch entry after remount from %s",
	(source) => {
		const router = createMemoryRouter([{ path: "*", element: <Frame /> }], {
			initialEntries: [source, { pathname: "/tasks/1", state: { tabLocation: source } }],
		});
		render(<RouterProvider router={router} />);
		fireEvent.click(screen.getByRole("button"));
		const { pathname, search, hash } = router.state.location;
		expect(router.state.historyAction).toBe("POP");
		expect(pathname + search + hash).toBe(source);
		router.dispose();
	},
);

test("a cold task deep link still returns to the task list", () => {
	const router = createMemoryRouter([{ path: "*", element: <Frame /> }], { initialEntries: ["/tasks/1"] });
	render(<RouterProvider router={router} />);
	fireEvent.click(screen.getByRole("button"));
	expect(router.state.location.pathname).toBe("/tasks");
	expect(router.state.historyAction).toBe("REPLACE");
	router.dispose();
});

test("direct quota Back restores the exact chat after visiting a child even after a remount", () => {
	const state = { fromChatQuota: true, tabLocation: "/ai/other?focus=old#anchor" };
	const router = createMemoryRouter([{ path: "*", element: <Frame /> }], {
		initialEntries: [state.tabLocation, { pathname: "/me/quota", state }, { pathname: "/me/quota/history", state }],
	});
	render(<RouterProvider router={router} />);
	fireEvent.click(screen.getByRole("button"));
	expect(router.state.location.pathname).toBe("/me/quota");
	expect(router.state.location.state).toEqual(state);
	fireEvent.click(screen.getByRole("button"));
	const { pathname, search, hash } = router.state.location;
	expect(pathname + search + hash).toBe(state.tabLocation);
	router.dispose();
});

test("ordinary quota Back still opens the phone settings list", () => {
	const router = createMemoryRouter([{ path: "*", element: <Frame /> }], { initialEntries: ["/me/quota"] });
	render(<RouterProvider router={router} />);
	fireEvent.click(screen.getByRole("button"));
	expect(router.state.location.pathname).toBe("/me");
	router.dispose();
});
