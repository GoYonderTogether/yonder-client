// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PersonalRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { RecallDetail } from "./recall-detail.tsx";
import { timelineDays } from "./recall-model.ts";
import { TimelineDay } from "./recall-rows.tsx";

const openFile = vi.hoisted(() => vi.fn());
vi.mock("../memory/record-source.tsx", () => ({
	ConnectorMessage: ({ eventId, source, threadId }: { eventId: string; source: string; threadId: string }) => (
		<div data-testid="source">{[eventId, source, threadId].join("/")}</div>
	),
}));
vi.mock("../memory/memory-file-detail.tsx", () => ({
	useOpenMemoryFile: () => openFile,
	useOpenPerson: () => vi.fn(),
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	usePeopleDirectory: () => ({ data: { people: [] } }),
}));
vi.mock("../memory/memory-navigation.ts", () => ({ useSourceNavigation: () => ({ target: vi.fn() }) }));
vi.mock("./recall-media.tsx", () => ({ RecordMedia: () => null }));
vi.mock("./recall-recording.tsx", () => ({ RecallRecording: () => null }));
vi.mock("./recall-map.tsx", () => ({ MapAction: () => null }));
vi.mock("../message-content.tsx", () => ({ MessageContent: ({ body }: { body: string }) => <p>{body}</p> }));

const i18n = createI18n("zh-CN");
const record: PersonalRecord = {
	id: "event:1",
	kind: "event",
	title: "约好见面",
	at: "2025-05-06T16:45:00",
	endsAt: "2025-05-06T17:15:00",
	saved: true,
	pinned: false,
	savedAt: "2025-05-12T20:00:00",
	tags: [],
	attachments: [],
};
function Journey() {
	const { state } = useLocation();
	return <span>{state?.memoryEntry}</span>;
}
function openDetail(overrides: Partial<PersonalRecord>) {
	return render(
		<I18nextProvider i18n={i18n}>
			<MemoryRouter initialEntries={["/memory"]}>
				<Routes>
					<Route path="/memory" element={<RecallDetail record={{ ...record, ...overrides }} onOpen={vi.fn()} />} />
					<Route path="/memory/timeline" element={<Journey />} />
				</Routes>
			</MemoryRouter>
		</I18nextProvider>,
	);
}
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

test("a saved WeChat memory shows its source time and navigates to the existing entry, never to a thread identifier", async () => {
	const { container } = openDetail({
		kind: "memory",
		id: "memory:1",
		entryId: "entry-1",
		connector: "wechat-history",
		threadRef: "opaque-value",
	});
	expect(screen.getByText("微信")).toBeVisible();
	expect(container.querySelector("time")).toHaveAttribute("datetime", record.at);
	expect(screen.getByText(/16:45–17:15/)).toBeVisible();
	expect(screen.queryByText(/opaque-value|20:00/)).toBeNull();
	expect(screen.getAllByRole("button")).toHaveLength(1);
	fireEvent.click(screen.getByRole("button", { name: "查看完整经历" }));
	expect(await screen.findByText("entry-1")).toBeVisible();
});

test("a calendar record keeps its linked source and spans local midnight", () => {
	openDetail({ connector: "apple-calendar", endsAt: "2025-05-07T08:30:00", path: "/calendar/agenda.md" });
	expect(screen.getByText("Apple 日历 · 日程")).toBeVisible();
	expect(screen.getByText(/5月6日 16:45.*5月7日 08:30/)).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "打开文档" }));
	expect(openFile).toHaveBeenCalledWith("/calendar/agenda.md", record.title);
});

test("an unlinked event displays a date without inventing an external action, midnight or private source label", () => {
	openDetail({ connector: "unknown-internal-key", at: "2025-05-06" });
	expect(screen.getByText("连接器")).toBeVisible();
	expect(screen.getByText("2025年5月6日")).toBeVisible();
	expect(screen.queryByText(/00:00|unknown-internal-key/)).toBeNull();
	expect(screen.queryByRole("button")).toBeNull();
	expect(screen.queryByRole("link")).toBeNull();
});

test("a connector conversation rechecks the selected event without exposing its cached snippet", () => {
	openDetail({ connector: "custom:chat", threadRef: "thread", text: "stale snippet" });
	expect(screen.getByText("聊天")).toBeVisible();
	expect(screen.getByTestId("source")).toHaveTextContent("1/custom:chat/thread");
	expect(screen.queryByText("stale snippet")).toBeNull();
});
test("a source label is display-only, even for two conversations with the same title", () => {
	const base = { ...record, connector: "custom:hidden-slug", threadRef: "thread" };
	const first = { ...base, recordSource: { brand: "wechat", preset: "group" } } satisfies PersonalRecord;
	const second = {
		...base,
		id: "event:2",
		connector: "custom:another-hidden-slug",
		recordSource: { brand: "qq", preset: "group" },
	} satisfies PersonalRecord;
	const [day] = timelineDays([first, second]).days;
	const onOpen = vi.fn();
	render(<I18nextProvider i18n={i18n}>{day && <TimelineDay day={day} onOpen={onOpen} />}</I18nextProvider>);
	expect(screen.getAllByText(record.title)).toHaveLength(2);
	fireEvent.click(screen.getByRole("button", { name: /微信 · 群聊/ }));
	expect(onOpen).toHaveBeenLastCalledWith(first);
	fireEvent.click(screen.getByRole("button", { name: /QQ · 群聊/ }));
	expect(onOpen).toHaveBeenLastCalledWith(second);
	expect(screen.queryByText(/hidden-slug|thread/)).toBeNull();
});
test("the day folds loaded events by app, preserves page order and opens each exact record", () => {
	const event: PersonalRecord = {
		...record,
		saved: false,
		connector: "custom:one",
		recordSource: { brand: "wechat", preset: "group" },
		title: "同名群",
		threadRef: "one",
	};
	const note: PersonalRecord = { ...record, kind: "note", id: "note:1", title: "随记内容", at: "2025-05-06T16:40:00" };
	const direct: PersonalRecord = {
		...event,
		id: "event:2",
		title: "小琳",
		connector: "custom:two",
		threadRef: "two",
		recordSource: { brand: "wechat", preset: "direct" },
		at: "2025-05-06T16:30:00",
	};
	const qq: PersonalRecord = {
		...event,
		id: "event:3",
		connector: "custom:three",
		recordSource: { brand: "qq", preset: "group" },
		at: "2025-05-06T16:20:00",
	};
	const chat: PersonalRecord = {
		...event,
		id: "event:4",
		title: "其他聊天",
		recordSource: { brand: "wechat", preset: "message" },
		at: "2025-05-06T16:10:00",
	};
	const onOpen = vi.fn();
	function axis(rows: PersonalRecord[], searching = false) {
		return (
			<I18nextProvider i18n={i18n}>
				{timelineDays(rows, searching).days.map((day) => (
					<TimelineDay day={day} key={day.date} onOpen={onOpen} />
				))}
			</I18nextProvider>
		);
	}
	const first = [qq, direct, note, event];
	const view = render(axis(first));
	const buttons = screen.getAllByRole("button");
	expect(buttons).toHaveLength(3);
	const group = screen.getByRole("button", { name: /微信.*已载入 2 条记录/ });
	expect(buttons[0]).toBe(group);
	expect(group).not.toHaveTextContent(/同名群|群聊|custom:/);
	expect(buttons[1]).toHaveTextContent(note.title);
	fireEvent.click(screen.getByRole("button", { name: /QQ · 群聊/ }));
	expect(onOpen).toHaveBeenLastCalledWith(qq);
	fireEvent.click(group);
	const next = [...first, qq, chat, { ...event, id: "event:5", at: "2025-05-05T23:59:00", title: "昨天" }];
	view.rerender(axis(next));
	expect(group).toHaveAttribute("aria-expanded", "true");
	expect(group).toHaveTextContent("已载入 3 条记录");
	expect(screen.getAllByRole("button", { name: /QQ · 群聊/ })).toHaveLength(1);
	expect(screen.getByText("昨天")).toBeVisible();
	for (const r of [direct, chat]) {
		fireEvent.click(screen.getByText(r.title));
		expect(onOpen).toHaveBeenLastCalledWith(r);
	}
	fireEvent.click(group);
	expect(screen.queryByText("其他聊天")).toBeNull();
	view.rerender(axis(next, true));
	expect(screen.getAllByRole("button")).toHaveLength(6);
	expect(screen.queryByRole("button", { expanded: false })).toBeNull();
});

test("unbranded channels never merge by display name or absorb an imported experience and its recording", () => {
	const common: PersonalRecord = { ...record, recordSource: { name: "Weekend", preset: "feed" }, saved: false };
	const rows = ["a", "b", "a", "b"].map((key, i) => ({ ...common, connector: `custom:${key}`, id: `event:${i}` }));
	const audio: PersonalRecord = { ...record, kind: "recording", meetingId: "audio", id: "recording:1" };
	const history: PersonalRecord = {
		...record,
		kind: "memory",
		connector: "wechat-history",
		sourceMeetingId: "audio",
		id: "memory:1",
	};
	const [day] = timelineDays([...rows, audio, history, { ...history, id: "memory:2", connector: "ai-history" }]).days;
	const onOpen = vi.fn();
	render(<I18nextProvider i18n={i18n}>{day && <TimelineDay day={day} onOpen={onOpen} />}</I18nextProvider>);
	const groups = screen.getAllByRole("button", { name: /Weekend.*已载入 2 条记录/ });
	expect(groups).toHaveLength(2);
	expect(screen.queryByText(/custom:/)).toBeNull();
	expect(day?.moments).toHaveLength(6);
	expect(day?.moments.find((m) => m.record === history)?.recording).toBe(audio);
});

test.each([
	[{ brand: "wechat", preset: "direct" }, "微信 · 私聊"],
	[{ brand: "wechat", preset: "message" }, "微信 · 聊天"],
	[{ name: "Kimi", preset: "assistant" }, "Kimi · AI 对话"],
	[{ preset: "feed" }, "动态"],
	[{ preset: "link" }, "分享链接"],
] as const)("labels the declared event without deriving its type from a conversation: %s", (recordSource, label) => {
	openDetail({ connector: "custom:chat", threadRef: "thread", recordSource });
	expect(screen.getByText(label)).toBeVisible();
});
test("unthreaded lifecycle records remain readable without an invented chat", () => {
	openDetail({ connector: "custom:chat", text: "Task finished" });
	expect(screen.getByText("Task finished")).toBeVisible();
	expect(screen.queryByTestId("source")).toBeNull();
	expect(screen.queryByRole("button")).toBeNull();
});
