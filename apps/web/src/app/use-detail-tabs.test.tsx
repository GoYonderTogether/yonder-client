// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryStorage } from "@yonder/ui-data";
import { useState } from "react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { useRecordingSidePage } from "../features/meetings/meeting-recording-host.tsx";
import { DetailDiscardDialog } from "./side-panel.tsx";
import { useDetailTabs } from "./use-detail-tabs.ts";
import { useModelDirtyGuard } from "./use-model-dirty-guard.tsx";

const storage = createMemoryStorage();
vi.mock("@yonder/ui-data", async (original) => ({ ...(await original<object>()), useData: () => ({ storage }) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

function Harness({ desktop }: { desktop: boolean }) {
	const { pathname, search } = useLocation();
	const [owner, setOwner] = useState("owner-a");
	const [recording, setRecording] = useState(false);
	const tabs = useDetailTabs(desktop, owner, pathname + search, false, "a");
	const guard = useModelDirtyGuard(desktop ? "wide" : "mobile", desktop, tabs);
	useRecordingSidePage(tabs, recording && pathname === "/ai/a", recording);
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
			<button type="button" onClick={() => tabs.push({ kind: "member", handle: "nested" })}>
				Open nested member
			</button>
			<button
				type="button"
				onClick={() =>
					tabs.open({ kind: "page", page: { key: "meeting:test", title: "Recording", content: <p>Original</p> } })
				}
			>
				Open recording
			</button>
			<button type="button" onClick={() => tabs.back()}>
				Back
			</button>
			<output aria-label="Current detail depth">
				{tabs.tabs.find((tab) => tab.key === tabs.active)?.entries.length ?? 0}
			</output>
			<output aria-label="Active side tab">
				{tabs.active ?? "closed"} {tabs.expanded ? "open" : "collapsed"}
			</output>
			<ul>
				{tabs.tabs.map((tab) => (
					<li key={tab.key}>{tab.key}</li>
				))}
			</ul>
			{guard.dialog}
			<DetailDiscardDialog layers={tabs} mode={desktop ? "wide" : "mobile"} desktop={desktop} />
		</>
	);
}

function mount(path = "/ai/a", desktop = true) {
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
	await act(() => router.navigate("/ai/b"));
	expect(active()).toHaveTextContent("closed collapsed");
	click("Open member");
	await act(() => router.navigate("/ai"));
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
	await act(() => router.navigate("/ai/a"));
	expect(active()).toHaveTextContent("recording:live open");
	await act(() => router.navigate("/memory/timeline"));
	click("Toggle recording");
	await act(() => router.navigate("/ai/a"));
	expect(active()).toHaveTextContent("closed collapsed");
	close();
});

test("desktop protects unsaved chat details before entering an item and keeps each item's own detail", async () => {
	const { router, close } = mount();
	click("Open group");
	click("Make dirty");
	await act(() => router.navigate("/ai/a?activity=items&focus=first"));
	click("app.cancel");
	expect(router.state.location.search).toBe("");
	expect(active()).toHaveTextContent("group:a open");
	await act(() => router.navigate("/ai/a?activity=items&focus=first"));
	click("app.discardChanges");
	expect(active()).toHaveTextContent("closed collapsed");
	click("Open member");
	await act(() => router.navigate("/ai/a?focus=first&lang=en#file"));
	expect(active()).toHaveTextContent("member:someone open");
	await act(() => router.navigate("/ai/a?focus=second"));
	expect(active()).toHaveTextContent("closed collapsed");
	await act(() => router.navigate(-1));
	expect(active()).toHaveTextContent("member:someone open");
	close();
});

test("leaving a dirty desktop sidebar prompts before switching, while phone navigation still resets its pane", async () => {
	const desktop = mount();
	click("Open group");
	click("Make dirty");
	await act(() => desktop.router.navigate("/ai/b"));
	expect(desktop.router.state.location.pathname).toBe("/ai/a");
	click("app.cancel");
	expect(active()).toHaveTextContent("group:a open");
	await act(() => desktop.router.navigate("/ai/b"));
	click("app.discardChanges");
	expect(desktop.router.state.location.pathname).toBe("/ai/b");
	expect(active()).toHaveTextContent("closed collapsed");
	desktop.close();

	const phone = mount("/ai/a", false);
	click("Open group");
	expect(active()).toHaveTextContent("group:a open");
	await act(() => phone.router.navigate("/ai/b"));
	await act(() => phone.router.navigate("/ai/a"));
	expect(active()).toHaveTextContent("closed collapsed");
	phone.close();
});

test.each([true, false])("chat opens only one peer detail but retains nested Back (desktop=%s)", async (desktop) => {
	const { close } = mount("/ai/a", desktop);
	click("Open group");
	click("Open nested member");
	expect(screen.getByLabelText("Current detail depth")).toHaveTextContent("2");
	click("Back");
	expect(active()).toHaveTextContent("group:a open");
	expect(screen.getByLabelText("Current detail depth")).toHaveTextContent("1");
	click("Open nested member");
	click("Open member");
	expect(active()).toHaveTextContent("member:someone open");
	expect(screen.getByLabelText("Current detail depth")).toHaveTextContent("1");
	expect(screen.getAllByRole("listitem")).toHaveLength(1);
	click("Open temporary page");
	expect(active()).toHaveTextContent("temporary open");
	click("Back");
	expect(active()).toHaveTextContent("closed collapsed");
	close();
});

test("replacing a detail asks before discarding its changes and doesn't reopen it after close", () => {
	const { close } = mount();
	click("Open group");
	click("Make dirty");
	click("Open member");
	click("app.cancel");
	expect(active()).toHaveTextContent("group:a open");
	click("Open member");
	click("app.discardChanges");
	expect(active()).toHaveTextContent("member:someone open");
	click("Back");
	expect(active()).toHaveTextContent("closed collapsed");
	close();
});

test("a chat detail doesn't destroy or reopen a separate live recording", () => {
	const { close } = mount();
	click("Toggle recording");
	click("Open member");
	expect(active()).toHaveTextContent("member:someone open");
	expect(screen.getAllByRole("listitem")).toHaveLength(2);
	click("Back");
	expect(active()).toHaveTextContent("recording:live collapsed");
	close();
});

test("legacy /tasks/scheduled shares the /tasks scope while task details stay separate", async () => {
	const { router, close } = mount("/tasks/scheduled");
	click("Open group");
	await act(() => router.navigate("/tasks"));
	expect(active()).toHaveTextContent("group:a open");
	await act(() => router.navigate("/tasks/one"));
	expect(active()).toHaveTextContent("closed collapsed");
	await act(() => router.navigate("/tasks/scheduled?source=legacy"));
	expect(active()).toHaveTextContent("group:a open");
	close();
});

test("browser back follows the desktop recording trail and leaves other tabs intact", async () => {
	const { router, close } = mount("/memory", true);
	click("Open member");
	click("Open recording");
	click("Open nested member");
	expect(screen.getByLabelText("Current detail depth")).toHaveTextContent("2");
	await act(() => router.navigate(-1));
	expect(screen.getByLabelText("Current detail depth")).toHaveTextContent("1");
	expect(active()).toHaveTextContent("meeting:test");
	await act(() => router.navigate(-1));
	expect(active()).toHaveTextContent("member:someone");
	close();
});

test("immediate browser back closes a desktop recording before its history push renders", async () => {
	const { router, close } = mount("/ai", true);
	click("Open recording");
	await act(() => router.navigate("/tasks/meeting"));
	click("Open member");
	const original = router.state.location.key;
	await act(async () => {
		screen.getByRole("button", { name: "Open recording" }).click();
		expect(router.state.location.state.detailHistory.depth).toBe(1);
		await router.navigate(-1);
	});
	expect(router.state.location.key).toBe(original);
	expect(active()).toHaveTextContent("member:someone");
	await act(() => router.navigate(-1));
	expect(router.state.location.pathname).toBe("/ai");
	expect(active()).toHaveTextContent("meeting:test open");
	await act(() => router.navigate(1));
	expect(router.state.location.key).toBe(original);
	expect(active()).toHaveTextContent("member:someone");
	close();
});
