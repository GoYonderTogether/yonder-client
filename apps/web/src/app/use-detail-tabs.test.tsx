// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryStorage } from "@yonder/ui-data";
import { useState } from "react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { useRecordingSidePage } from "./meeting-recording-host.tsx";
import { useDetailTabs } from "./use-detail-tabs.ts";
import { useModelDirtyGuard } from "./use-model-dirty-guard.tsx";

const storage = createMemoryStorage();
vi.mock("@yonder/ui-data", async (original) => ({ ...(await original<object>()), useData: () => ({ storage }) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

function Harness({ desktop }: { desktop: boolean }) {
	const { pathname } = useLocation();
	const [owner, setOwner] = useState("owner-a");
	const [recording, setRecording] = useState(false);
	const tabs = useDetailTabs(desktop, owner, pathname, false, ["a", true]);
	const guard = useModelDirtyGuard(desktop ? "wide" : "mobile", desktop, tabs);
	useRecordingSidePage(tabs, recording && pathname === "/messages/a", recording);
	return (
		<>
			<button type="button" onClick={() => tabs.open({ kind: "group", conversationId: "a" })}>
				Open group
			</button>
			<button type="button" onClick={() => tabs.open({ kind: "member", handle: "someone" })}>
				Open member
			</button>
			<button
				type="button"
				onClick={() =>
					tabs.open({ kind: "page", page: { key: "temporary", title: "Temporary", content: <p>Live content</p> } })
				}
			>
				Open temporary page
			</button>
			<button type="button" onClick={() => tabs.controlsFor("group:a", "group:a").setDirty?.(true)}>
				Make dirty
			</button>
			<button type="button" onClick={tabs.collapse}>
				Collapse
			</button>
			<button type="button" onClick={() => setOwner(owner === "owner-a" ? "owner-b" : "owner-a")}>
				Switch account
			</button>
			<button type="button" onClick={() => setRecording(!recording)}>
				Toggle recording
			</button>
			<output aria-label="Active side tab">
				{tabs.active ?? "closed"} {tabs.expanded ? "open" : "collapsed"}
			</output>
			<ul>
				{tabs.tabs.map((tab) => (
					<li key={tab.key}>{tab.key}</li>
				))}
			</ul>
			{guard.dialog}
		</>
	);
}

function mount(path = "/messages/a", desktop = true) {
	const router = createMemoryRouter([{ path: "*", element: <Harness desktop={desktop} /> }], {
		initialEntries: [path],
	});
	const { unmount } = render(<RouterProvider router={router} />);
	return {
		router,
		close: () => {
			unmount();
			router.dispose();
		},
	};
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const active = () => screen.getByLabelText("Active side tab");

beforeEach(() => storage.clear());

test("desktop restores each chat, task and memory location independently", async () => {
	const { router, close } = mount();
	click("Open group");
	click("Collapse");
	await act(() => router.navigate("/messages/b"));
	expect(active()).toHaveTextContent("closed collapsed");
	click("Open member");
	await act(() => router.navigate("/messages/main"));
	expect(active()).toHaveTextContent("group:a collapsed");
	await act(() => router.navigate("/tasks/one"));
	click("Open temporary page");
	await act(() => router.navigate("/tasks/two"));
	expect(active()).toHaveTextContent("closed collapsed");
	await act(() => router.navigate("/tasks/one"));
	expect(active()).toHaveTextContent("temporary open");
	await act(() => router.navigate("/memory/about"));
	click("Open member");
	await act(() => router.navigate("/memory/timeline"));
	expect(active()).toHaveTextContent("closed collapsed");
	click("Open group");
	await act(() => router.navigate("/memory/files/%2Fnotes%2Ffirst.md"));
	expect(active()).toHaveTextContent("closed collapsed");
	await act(() => router.navigate("/memory/about"));
	expect(active()).toHaveTextContent("member:someone open");
	close();
});

test("a restart restores serializable sidebar choices for only the current account", () => {
	const first = mount();
	click("Open group");
	click("Open temporary page");
	click("Toggle recording");
	first.close();
	const second = mount();
	expect(screen.getByRole("listitem")).toHaveTextContent("group:a");
	expect(active()).toHaveTextContent("group:a collapsed");
	click("Switch account");
	expect(active()).toHaveTextContent("closed collapsed");
	click("Switch account");
	expect(active()).toHaveTextContent("group:a collapsed");
	second.close();
});

test("a finished recording is removed even if the owner stops while viewing another scope", async () => {
	const { router, close } = mount();
	click("Toggle recording");
	expect(active()).toHaveTextContent("recording:live open");
	await act(() => router.navigate("/tasks/one"));
	expect(active()).toHaveTextContent("closed collapsed");
	await act(() => router.navigate("/messages/a"));
	expect(active()).toHaveTextContent("recording:live open");
	await act(() => router.navigate("/memory/timeline"));
	click("Toggle recording");
	await act(() => router.navigate("/messages/a"));
	expect(active()).toHaveTextContent("closed collapsed");
	close();
});

test("leaving a dirty desktop sidebar prompts before switching, while phone navigation still resets its pane", async () => {
	const desktop = mount();
	click("Open group");
	click("Make dirty");
	await act(() => desktop.router.navigate("/messages/b"));
	expect(desktop.router.state.location.pathname).toBe("/messages/a");
	click("app.cancel");
	expect(active()).toHaveTextContent("group:a open");
	await act(() => desktop.router.navigate("/messages/b"));
	click("app.discardChanges");
	expect(desktop.router.state.location.pathname).toBe("/messages/b");
	expect(active()).toHaveTextContent("closed collapsed");
	desktop.close();

	const phone = mount("/messages/a", false);
	click("Open group");
	expect(active()).toHaveTextContent("group:a open");
	await act(() => phone.router.navigate("/messages/b"));
	await act(() => phone.router.navigate("/messages/a"));
	expect(active()).toHaveTextContent("closed collapsed");
	phone.close();
});
