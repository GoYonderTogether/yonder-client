// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PersonalRecord, PersonalRecordQuery } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { ShellProvider } from "@yonder/ui-shell";
import { I18nextProvider } from "react-i18next";
import { BrowserRouter, MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { RecordDockProvider } from "../../app/record-dock.tsx";
import { recordDetailTarget } from "../../app/use-frame-back.ts";
import { recordTaskLink } from "./recall-model.ts";
import { RecordsPage, RecordsSidebar } from "./records-page.tsx";

const pin = vi.hoisted(() => vi.fn());
const notice = vi.hoisted(() => vi.fn());
vi.mock("../../features/shared/notice.tsx", () => ({ useAppNotice: () => notice }));
const record: PersonalRecord = {
	id: "note:1",
	kind: "note",
	title: "Private note",
	at: "2026-12-23",
	tags: [],
	attachments: [],
	saved: true,
	pinned: false,
};
let opened = record;
const sidebarTags = vi.hoisted(() => vi.fn((): string[] => []));
const searchQuery = vi.hoisted(() => vi.fn());
const hit: PersonalRecord = {
	...record,
	id: "recording:m",
	kind: "recording",
	meetingId: "m",
	title: "Trip plan",
	tags: ["hike"],
};
const task: PersonalRecord = { ...record, kind: "item", id: "item:schedule", itemId: "run_1", title: "Daily plan" };
let listing = record;
let timeline: PersonalRecord[] = [];
let searchHit = hit;
vi.mock("./records-api.ts", () => ({
	useRecordTags: () => ({ tags: sidebarTags().map((name) => ({ name, count: 1 })) }),
	useRecord: () => ({ data: opened }),
	useRecords: (query: PersonalRecordQuery, enabled = true) => {
		if (query.view === "home") return { records: [listing] };
		if (query.limit === 500 && query.mode !== "topics") return { records: query.mode ? [] : [listing, ...timeline] };
		if (enabled && query.mode !== "topics") searchQuery(query);
		return { records: enabled && query.q !== "absent" ? [searchHit] : [] };
	},
	useRecordActions: () => ({ change: { mutate: pin }, remove: {} }),
}));
vi.mock("@yonder/ui-data", () => ({
	usePerson: () => ({ id: "test" }),
	useBot: () => ({ displayName: "小未" }),
	useMemoryFile: () => ({ isSuccess: false }),
}));
vi.mock("./record-feed.tsx", () => ({
	RecordFeed: ({ activeTag, onOpen }: { activeTag: string; onOpen: (r: PersonalRecord) => void }) => (
		<button type="button" onClick={() => onOpen(listing)}>
			{activeTag ? "Filtered notes" : "Saved notes"}
		</button>
	),
}));
vi.mock("./record-composer.tsx", () => ({ RecordComposer: () => null }));
vi.mock("./recall-detail.tsx", () => ({
	RecallDetail: ({ search }: { search?: string }) => {
		const location = useLocation();
		return <p title={location.search}>{search || "Note details"}</p>;
	},
}));
vi.mock("./record-preview.ts", () => ({ recordTitle: (r: PersonalRecord) => r.title }));
const i18n = createI18n("zh-CN");
afterEach(() => {
	cleanup();
	opened = record;
	listing = record;
	timeline = [];
	searchHit = hit;
	vi.resetAllMocks();
});

function TaskRoute() {
	const { pathname, state } = useLocation();
	const navigate = useNavigate();
	const target = recordDetailTarget(state);
	return (
		<>
			<button type="button" onClick={() => navigate(-1)}>
				{pathname}
			</button>
			{target && (
				<button type="button" onClick={() => navigate(target.to, { replace: true, state: target.state })}>
					{state.fromRecord}
				</button>
			)}
		</>
	);
}
function RecordRoutes({ sidebar = false }) {
	return (
		<Routes>
			<Route
				path="/memory"
				element={
					<>
						{sidebar && <RecordsSidebar />}
						<RecordsPage />
					</>
				}
			/>
			<Route path="/tasks/:id" element={<TaskRoute />} />
		</Routes>
	);
}

test.each([
	{ name: "Filtered notes", search: "", state: { recordTag: { owner: "test", name: "hike" } } },
	{ name: task.title, search: "?view=recall&mode=timeline", state: { recallTag: "hike" } },
	{ name: "Daily plan", search: "", state: null },
])("an item in $name goes straight to its run and restores the list on Back", async ({ name, search, state }) => {
	opened = listing = { ...task, pinned: true };
	const { container } = render(
		<I18nextProvider i18n={i18n}>
			<MemoryRouter initialEntries={[{ pathname: "/memory", search, state }]}>
				<ShellProvider value={{ mode: "wide", left: null, meOpen: false, listVisible: true }}>
					<RecordRoutes sidebar />
				</ShellProvider>
			</MemoryRouter>
		</I18nextProvider>,
	);
	const frame = () => container.querySelector<HTMLElement>(".records")?.closest<HTMLElement>("[data-frame-scroll]");
	const scroll = frame();
	if (!scroll) throw new Error("missing records scroller");
	fireEvent.scroll(scroll, { target: { scrollTop: 417 } });
	fireEvent.click(screen.getByText(name));
	expect(screen.queryByText("Note details")).toBeNull();
	expect(await screen.findByText(task.id)).toBeVisible();
	fireEvent.click(screen.getByText("/tasks/run_1"));
	expect(await screen.findByText(name)).toBeVisible();
	expect(frame()?.scrollTop).toBe(417);
	expect(pin).not.toHaveBeenCalled();
});

test.each([
	{ label: /其余资料/, at: record.at, original: false },
	{ label: /更多日期的资料/, at: "2026-12-21", original: false },
	{ label: /更多日期的资料/, at: "2026-12-21", original: true },
])(
	"Back reopens only the unsaved task group, including after viewing the original: %j",
	async ({ label, at, original }) => {
		opened = listing = { ...task, saved: false, pinned: false, at };
		timeline = [
			record,
			{
				...listing,
				id: "item:other",
				itemId: "run_2",
				title: "Other task",
				at: at === record.at ? "2026-12-21" : record.at,
			},
		];
		render(
			<I18nextProvider i18n={i18n}>
				<MemoryRouter initialEntries={["/memory?view=recall&mode=timeline"]}>
					<ShellProvider value={{ mode: "wide", left: null, meOpen: false }}>
						<RecordRoutes />
					</ShellProvider>
				</MemoryRouter>
			</I18nextProvider>,
		);
		expect(screen.queryByText(task.title)).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: label }));
		fireEvent.click(screen.getByText(task.title));
		if (original) {
			fireEvent.click(await screen.findByText(task.id));
			fireEvent.click(await screen.findByRole("button", { name: "返回" }));
		} else fireEvent.click(await screen.findByText("/tasks/run_1"));
		expect(await screen.findByText(task.title)).toBeVisible();
		expect(screen.queryByText("Other task")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "收起资料" }));
		expect(screen.queryByText(task.title)).toBeNull();
		expect(pin).not.toHaveBeenCalled();
	},
);

test("only unambiguous task records can bypass the record viewer", () => {
	const location = { pathname: "/memory", search: "", hash: "", key: "visit", state: null };
	for (const itemId of [
		"",
		"  ",
		".",
		"..",
		"a/b",
		"new",
		"scheduled",
		"local-new",
		"local-00000000-0000-0000-0000-000000000001",
	]) {
		expect(recordTaskLink({ ...task, itemId }, location, true)).toBeUndefined();
	}
	for (const kind of [
		"note",
		"recording",
		"message",
		"memory",
		"event",
		"file",
		"attachment",
		"photo",
		"place",
	] as const)
		expect(recordTaskLink({ ...task, kind }, location)).toBeUndefined();
	for (const source of [
		{ path: "work.md" },
		{ meetingId: "m" },
		{ sourceMeetingId: "m" },
		{ url: "https://example.org" },
	])
		expect(recordTaskLink({ ...task, ...source }, location)).toBeUndefined();
});

test.each(["mobile", "wide"] as const)(
	"detail back restores the exact All records result and position in %s",
	async (mode) => {
		const { container } = render(
			<I18nextProvider i18n={i18n}>
				<MemoryRouter initialEntries={["/memory"]}>
					<ShellProvider value={{ mode, left: null, meOpen: false }}>
						<RecordsPage />
					</ShellProvider>
				</MemoryRouter>
			</I18nextProvider>,
		);
		const scroll = container.querySelector<HTMLElement>("[data-frame-scroll]");
		if (!scroll) throw new Error("missing scrolling element");
		scroll.scrollTop = 135;
		fireEvent.scroll(scroll);
		expect(screen.getByRole("radio", { name: "重点" })).toBeChecked();
		expect(screen.getByRole("button", { name: "记一条" })).toBeEnabled();
		fireEvent.click(screen.getByRole("radio", { name: "全部记录" }));
		expect(screen.queryByRole("button", { name: "返回" })).toBeNull();
		expect(screen.getByRole("button", { name: "记一条" })).toBeEnabled();
		expect(screen.getByRole("button", { name: "搜索记录、文件或地点" })).toBeEnabled();
		scroll.scrollTop = 417;
		fireEvent.scroll(scroll);
		fireEvent.click(screen.getByText(record.title));
		await screen.findByText("Note details");
		expect(scroll.scrollTop).toBe(0);
		fireEvent.click(screen.getByRole("button", { name: "固定到重点顶部" }));
		expect(pin).toHaveBeenCalledWith({ id: record.id, pinned: true }, expect.anything());
		fireEvent.click(screen.getByRole("button", { name: "返回" }));
		await screen.findByText(record.title);
		expect(scroll.scrollTop).toBe(417);
		fireEvent.click(screen.getByRole("radio", { name: "重点" }));
		await screen.findByText("Saved notes");
		expect(scroll.scrollTop).toBe(135);
	},
);

test("the All records tab opens the existing About page even when the preview has no content", () => {
	window.history.replaceState(null, "", "/memory");
	render(
		<I18nextProvider i18n={i18n}>
			<BrowserRouter>
				<ShellProvider value={{ mode: "mobile", left: null, meOpen: false }}>
					<RecordsPage />
				</ShellProvider>
			</BrowserRouter>
		</I18nextProvider>,
	);
	expect(screen.queryByText("小未对我的了解")).toBeNull();
	fireEvent.click(screen.getByRole("radio", { name: "全部记录" }));
	fireEvent.click(screen.getByRole("button", { name: "小未对我的了解" }));
	expect(window.location.pathname).toBe("/memory/about");
});

async function launchSearch(mode: "wide" | "mobile", result = hit) {
	if (mode === "mobile") {
		Object.assign(HTMLDialogElement.prototype, {
			showModal(this: HTMLDialogElement) {
				this.open = true;
			},
			close(this: HTMLDialogElement) {
				this.open = false;
			},
			getAnimations() {
				return [];
			},
		});
	}
	window.history.replaceState(null, "", mode === "mobile" ? "/memory?view=recall&mode=map" : "/memory");
	opened = searchHit = result;
	render(
		<I18nextProvider i18n={i18n}>
			<BrowserRouter>
				<RecordDockProvider enabled>
					<ShellProvider value={{ mode, desktop: mode === "wide", left: null, meOpen: false }}>
						<RecordRoutes />
					</ShellProvider>
				</RecordDockProvider>
			</BrowserRouter>
		</I18nextProvider>,
	);
	expect(screen.queryByRole("button", { name: "记一条" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "搜索记录、文件或地点" }));
	const input = await screen.findByRole("searchbox");
	expect(input).toHaveFocus();
	expect(searchQuery).not.toHaveBeenCalled();
	expect(screen.queryByText("Trip plan")).toBeNull();
	return input;
}

test.each(["mobile", "wide"] as const)(
	"returning from an item in %s restores search once, then allows closing",
	async (mode) => {
		const input = await launchSearch(mode, { ...task, tags: ["hike"] });
		fireEvent.change(input, { target: { value: "mountain" } });
		fireEvent.click(screen.getByRole("button", { name: "筛选" }));
		fireEvent.change(screen.getByLabelText("标签"), { target: { value: "hike" } });
		const result = await screen.findByRole("button", { name: /Daily plan/ });
		const list = result.closest(".overflow-y-auto");
		if (!list) throw new Error("missing results");
		list.scrollTop = 135;
		fireEvent.click(result);
		await screen.findByText(task.id);
		expect(window.location.pathname).toBe("/tasks/run_1");
		expect(JSON.stringify(window.history.state)).not.toContain("mountain");
		if (mode === "wide") {
			fireEvent.click(screen.getByText(task.id));
			await screen.findByText("Note details");
			fireEvent.click(screen.getByRole("button", { name: "返回" }));
		} else window.history.back();
		expect(await screen.findByRole("searchbox")).toHaveValue("mountain");
		expect(screen.getByLabelText("标签")).toHaveValue("hike");
		expect(screen.getByRole("button", { name: /Daily plan/ }).closest(".overflow-y-auto")?.scrollTop).toBe(135);
		if (mode === "mobile") window.history.back();
		else fireEvent.click(screen.getByRole("button", { name: "关闭" }));
		await waitFor(() => expect(screen.queryByRole("searchbox")).toBeNull());
		expect(window.location.pathname).toBe("/memory");
		fireEvent.click(screen.getByRole("button", { name: "搜索记录、文件或地点" }));
		expect(await screen.findByRole("searchbox")).toHaveValue("");
	},
);

test.each(["mobile", "wide"] as const)(
	"search in %s keeps its filters, query and scroll on detail back, with no query in the URL",
	async (mode) => {
		const input = await launchSearch(mode);
		fireEvent.change(input, { target: { value: "mountain" } });
		fireEvent.click(screen.getByRole("button", { name: "筛选" }));
		fireEvent.change(screen.getByLabelText("标签"), { target: { value: "hike" } });
		const result = await screen.findByRole("button", { name: /Trip plan/ });
		expect(searchQuery).toHaveBeenLastCalledWith({ view: "all", q: "mountain", tag: "hike", limit: 50 });
		const list = result.closest(".overflow-y-auto");
		if (!list) throw new Error("missing search results scroller");
		list.scrollTop = 135;
		fireEvent.click(result);
		const detail = await screen.findByText("mountain");
		expect(detail.title).not.toContain("mountain");
		expect(detail.title).not.toContain("hike");
		fireEvent.click(screen.getByRole("button", { name: "返回" }));
		expect(await screen.findByRole("searchbox")).toHaveValue("mountain");
		expect(screen.getByLabelText("标签")).toHaveValue("hike");
		expect(screen.getByRole("button", { name: /Trip plan/ }).closest(".overflow-y-auto")?.scrollTop).toBe(135);
		if (mode === "mobile") window.history.back();
		else fireEvent.click(screen.getByRole("button", { name: "关闭" }));
		await waitFor(() => expect(screen.queryByRole("searchbox")).toBeNull());
		expect(window.location.search).toBe(mode === "mobile" ? "?view=recall&mode=map" : "");
	},
);

test("the last selected source or segment wins, dates are validated and filter reset keeps the query", async () => {
	const input = await launchSearch("wide");
	fireEvent.click(screen.getByRole("button", { name: "录音" }));
	expect(searchQuery).toHaveBeenLastCalledWith({ view: "all", kind: "recording", limit: 50 });
	fireEvent.click(screen.getByRole("button", { name: "筛选" }));
	fireEvent.change(screen.getByLabelText("来源"), { target: { value: "note" } });
	expect(screen.getByRole("button", { name: "全部" })).toHaveAttribute("aria-current", "page");
	expect(searchQuery).toHaveBeenLastCalledWith({ view: "all", kind: "note", limit: 50 });
	fireEvent.click(screen.getByRole("button", { name: "文件" }));
	expect(screen.getByLabelText("来源")).toHaveValue("");
	expect(searchQuery).toHaveBeenLastCalledWith({ view: "all", mode: "files", limit: 50 });
	fireEvent.change(screen.getByLabelText("从"), { target: { value: "2026-12-23" } });
	fireEvent.change(screen.getByLabelText("到"), { target: { value: "2026-12-21" } });
	expect(screen.getByRole("alert")).toHaveTextContent("结束日期不能早于开始日期");
	expect(screen.queryByText("Trip plan")).toBeNull();
	fireEvent.change(screen.getByLabelText("到"), { target: { value: "2026-12-24" } });
	expect(searchQuery).toHaveBeenLastCalledWith({
		view: "all",
		mode: "files",
		limit: 50,
		from: new Date(2026, 11, 23).toISOString(),
		to: new Date(2026, 11, 25).toISOString(),
	});
	fireEvent.click(screen.getByRole("button", { name: "筛选" }));
	expect(screen.getByText(/从 2026-12-23/)).toBeVisible();
	fireEvent.change(input, { target: { value: "absent" } });
	fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));
	expect(await screen.findByText("没有找到符合条件的记录")).toBeVisible();
	expect(searchQuery).toHaveBeenLastCalledWith({ view: "all", q: "absent", limit: 50 });
	fireEvent.click(screen.getByRole("button", { name: "清除搜索内容" }));
	expect(input).toHaveValue("");
	expect(input).toHaveFocus();
	expect(screen.queryByText("Trip plan")).toBeNull();
});

function openRecord(overrides: Partial<PersonalRecord>) {
	opened = { ...record, kind: "message", id: "message:1", saved: false, ...overrides };
	const tree = (
		<I18nextProvider i18n={i18n}>
			<MemoryRouter initialEntries={[`/memory?view=recall&record=${encodeURIComponent(opened.id)}`]}>
				<ShellProvider value={{ mode: "mobile", left: null, meOpen: false }}>
					<RecordsPage />
				</ShellProvider>
			</MemoryRouter>
		</I18nextProvider>
	);
	return render(tree);
}

test.each(["recording", "message", "photo", "attachment", "file", "place", "memory", "event", "item"] as const)(
	"an unmarked %s has a single one-tap bookmark, with a receipt",
	(kind) => {
		openRecord({ kind, id: `${kind}:1` });
		pin.mockImplementation((_body, callbacks) => callbacks.onSuccess());
		expect(screen.queryByRole("button", { name: "固定到重点顶部" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "标为重点" }));
		expect(pin).toHaveBeenCalledTimes(1);
		expect(pin).toHaveBeenCalledWith({ id: opened.id, saved: true }, expect.anything());
		expect(notice).toHaveBeenCalledWith({ key: opened.id, text: "已标为重点", tone: "success" });
	},
);

test.each([false, true])(
	"a saved source has one menu to toggle the pin without changing the saved date (pinned=%s)",
	(pinned) => {
		openRecord({ saved: true, pinned });
		fireEvent.click(screen.getByRole("button", { name: pinned ? "已固定" : "已标为重点" }));
		expect(pin).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("menuitem", { name: pinned ? "取消固定，保留重点" : "固定到重点顶部" }));
		expect(pin).toHaveBeenCalledWith({ id: opened.id, pinned: !pinned }, expect.anything());
	},
);

test.each([false, true])("removing a source undoes both marks without deleting the original (pinned=%s)", (pinned) => {
	openRecord({ saved: true, pinned });
	fireEvent.click(screen.getByRole("button", { name: pinned ? "已固定" : "已标为重点" }));
	fireEvent.click(screen.getByRole("menuitem", { name: "从重点移除" }));
	expect(pin).toHaveBeenCalledWith({ id: opened.id, pinned: false, saved: false }, expect.anything());
});

test("an older pin-only source stays in Records after unpinning", () => {
	openRecord({ saved: false, pinned: true });
	fireEvent.click(screen.getByRole("button", { name: "已固定" }));
	fireEvent.click(screen.getByRole("menuitem", { name: "取消固定，保留重点" }));
	expect(pin).toHaveBeenCalledWith({ id: opened.id, pinned: false, saved: true }, expect.anything());
});

test("a recurring plan can only be pinned, clearing any obsolete saved mark on unpin", () => {
	openRecord({
		kind: "item",
		pinned: true,
		saved: true,
		id: "item:sch_1",
		schedule: { kind: "daily", atTime: "08:00", weekdays: [], timezone: "Asia/Shanghai" },
	});
	expect(screen.queryByRole("button", { name: "标为重点" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "取消固定，从重点移除" }));
	expect(pin).toHaveBeenCalledWith({ id: opened.id, pinned: false, saved: false }, expect.anything());
	expect(screen.queryByRole("menu")).toBeNull();
});

test("a failed bookmark keeps the original action available", () => {
	openRecord({ kind: "recording", meetingId: "m" });
	pin.mockImplementation((_body, callbacks) => callbacks.onError());
	fireEvent.click(screen.getByRole("button", { name: "标为重点" }));
	expect(notice).toHaveBeenCalledWith(expect.objectContaining({ tone: "error" }));
	expect(screen.getByRole("button", { name: "标为重点" })).toBeEnabled();
});

test("clicking the selected sidebar tag again restores all records", () => {
	sidebarTags.mockReturnValue(["吃饭", "旅行"]);
	render(
		<I18nextProvider i18n={i18n}>
			<MemoryRouter initialEntries={["/memory"]}>
				<ShellProvider value={{ mode: "wide", left: null, meOpen: false, listVisible: true }}>
					<RecordsSidebar />
					<RecordsPage />
				</ShellProvider>
			</MemoryRouter>
		</I18nextProvider>,
	);
	const tag = (name: string) => screen.getByRole("link", { name });
	fireEvent.click(tag("吃饭"));
	expect(tag("吃饭").getAttribute("aria-current")).toBe("page");
	expect(screen.getByText("Filtered notes")).toBeTruthy();
	fireEvent.click(tag("旅行"));
	expect(tag("旅行").getAttribute("aria-current")).toBe("page");
	fireEvent.click(tag("旅行"));
	expect(tag("旅行").hasAttribute("aria-current")).toBe(false);
	expect(tag("全部重点").getAttribute("aria-current")).toBe("page");
	expect(screen.getByText("Saved notes")).toBeTruthy();
});
