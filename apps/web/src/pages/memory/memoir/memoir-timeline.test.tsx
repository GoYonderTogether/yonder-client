// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { MemoirTimeline } from "./memoir-timeline.tsx";

const state = vi.hoisted(() => ({
	memoir: {
		period: null as unknown,
		themes: [],
		path: undefined as string | undefined,
		file: undefined,
		loading: false,
		error: null,
		fallbacks: [],
	},
}));
vi.mock("./use-memoir.ts", () => ({ useMemoir: () => state.memoir }));
vi.mock("../memory-timeline.tsx", () => ({ BasicMemoryTimeline: () => <div>Original timeline</div> }));
vi.mock("../memory-file.tsx", () => ({ MemoryFilePage: ({ path }: { path: string }) => <div>{path}</div> }));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useMe: () => ({ data: { member: { id: "owner" } } }),
}));
const show = () =>
	render(
		<MemoryRouter>
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<MemoirTimeline />
			</I18nextProvider>
		</MemoryRouter>,
	);
beforeEach(() => {
	localStorage.clear();
	state.memoir = {
		period: null,
		themes: [],
		path: undefined,
		file: undefined,
		loading: false,
		error: null,
		fallbacks: [],
	};
});
test("a saved memoir choice with its files removed opens the timeline", () => {
	localStorage.setItem("yonder.memory.mode:owner", "memoir");
	show();
	expect(screen.getByText("Original timeline")).toBeVisible();
});
test("malformed period stays readable as a file and timeline preference survives another render", () => {
	state.memoir.path = "/notes/memoir/period/index.md";
	const view = show();
	expect(screen.getByText(state.memoir.path)).toBeVisible();
	fireEvent.click(screen.getByRole("radio", { name: "时间线" }));
	expect(screen.getByText("Original timeline")).toBeVisible();
	expect(localStorage.getItem("yonder.memory.mode:owner")).toBe("timeline");
	view.unmount();
	show();
	expect(screen.getByText("Original timeline")).toBeVisible();
});
