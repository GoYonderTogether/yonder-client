// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { EntityProfile, MemoryEntry } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ProductLinkContext, type ProductTarget, productTarget, useProductLinks } from "../app/product-links.ts";
import { AppNoticeProvider } from "../features/shared/notice.tsx";
import { ItemSessionTitle } from "./item-session-title.tsx";
import { EntryDrawer } from "./memory/memory-drawer.tsx";
import { MemoryMarkdown } from "./memory/memory-markdown.tsx";
import { MessageContent } from "./message-content.tsx";
import {
	canonicalRecordingHref,
	isSiteRecordingLink,
	parseRecordingLink,
	RecordingReference,
} from "./recording-reference.tsx";

const ENTITY_ID = "ent_0123456789ABCDEFGHJKMNPQRS";
const RECORDING_ID = "mtg_0123456789ABCDEFGHJKMNPQRS";
const VALID_URL = `https://yonderbot.net/open/recording/${RECORDING_ID}/80000`;

const entityProfile: EntityProfile = {
	id: ENTITY_ID,
	type: "person",
	name: "刀哥",
	path: "/people/刀哥.md",
	avatar: { kind: "initial" },
};

const renameMutate = vi.fn();
const renameReset = vi.fn();

vi.mock("@yonder/ui-data", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@yonder/ui-data")>();
	return {
		...actual,
		useData: () => ({ realtime: { subscribeEvents: () => () => {} } }),
		useEntityProfile: (id: string) => ({ data: id === ENTITY_ID ? entityProfile : undefined, error: null }),
		useMeeting: () => ({ data: undefined, error: null }),
		usePerson: () => ({ id: "person_1" }),
		useRenameItemSession: () => ({ mutate: renameMutate, reset: renameReset, isPending: false, isError: false }),
	};
});

vi.mock("../preview/use-attachment-blob.ts", () => ({
	useAttachmentBlob: () => ({ blob: undefined, load: async () => undefined, loading: false, error: false }),
}));
vi.mock("../lib/use-object-url.ts", () => ({ useObjectUrl: () => undefined }));

function makeLinks(open = vi.fn()) {
	const resolve = (href: string): ProductTarget | null => productTarget(href);
	return { links: { resolve, open }, open };
}

function renderWithProviders(
	node: ReactNode,
	links: { resolve: (href: string) => ProductTarget | null; open: (target: ProductTarget) => void } | null,
) {
	return render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<MemoryRouter initialEntries={["/memory"]}>
				<ProductLinkContext value={links}>{node}</ProductLinkContext>
			</MemoryRouter>
		</I18nextProvider>,
	);
}

const INVALID_URLS = [
	"https://yonderbot.net/open/recording/mtg_short/1000",
	"https://yonderbot.net/open/recording/mtg_0123456789abcdefghjkmnpqrs/1000",
	"https://yonderbot.net/open/recording/mtg_0123456789ABCDEFGHJKMNPQRI/1000",
	"https://yonderbot.net/open/recording/mtg_8123456789ABCDEFGHJKMNPQRS/1000",
	"https://yonderbot.net/open/recording/mtg_A123456789ABCDEFGHJKMNPQRS/1000",
	"https://yonderbot.net/open/recording/not_0123456789ABCDEFGHJKMNPQRS/1000",
	`https://yonderbot.net/open/recording/../recording/${RECORDING_ID}/1000`,
	`https://yonderbot.net/open/foo/../recording/${RECORDING_ID}/1000`,
	`https://yonderbot.net/open/recording/./${RECORDING_ID}/1000`,
	`https://yonderbot.net/open/recording//${RECORDING_ID}/1000`,
	`https://yonderbot.net/open/recording/${RECORDING_ID}%2F1000`,
	`https://yonderbot.net/open/recording/${RECORDING_ID}`,
	`https://yonderbot.net/open/recording/${RECORDING_ID}/`,
	`https://yonderbot.net/open/recording/${RECORDING_ID}/-1`,
	`https://yonderbot.net/open/recording/${RECORDING_ID}/01`,
	`https://yonderbot.net/open/recording/${RECORDING_ID}/12.5`,
	`https://yonderbot.net/open/recording/${RECORDING_ID}/abc`,
	`https://yonderbot.net/open/recording/${RECORDING_ID}/9999999999999999999999`,
	`https://yonderbot.net/open/recording/${RECORDING_ID}/1000/extra`,
	`${VALID_URL}?sig=secret`,
	`${VALID_URL}#t=10`,
	` ${VALID_URL}`,
	`${VALID_URL} `,
	`https://user@yonderbot.net/open/recording/${RECORDING_ID}/1000`,
	`http://yonderbot.net/open/recording/${RECORDING_ID}/1000`,
	`https://yonderbot.net:443/open/recording/${RECORDING_ID}/1000`,
	`https://yonderbot.net:8443/open/recording/${RECORDING_ID}/1000`,
	`https://YONDERBOT.NET/open/recording/${RECORDING_ID}/1000`,
	`HTTPS://yonderbot.net/open/recording/${RECORDING_ID}/1000`,
];

beforeEach(() => {
	renameMutate.mockReset();
	renameReset.mockReset();
});

describe("recording link parsing", () => {
	test("accepts canonical https recording links including zero startMs", () => {
		expect(parseRecordingLink(`https://yonderbot.net/open/recording/${RECORDING_ID}/0`)).toEqual({
			recordingId: RECORDING_ID,
			startMs: 0,
			href: `https://yonderbot.net/open/recording/${RECORDING_ID}/0`,
		});
		expect(parseRecordingLink(VALID_URL)).toEqual({
			recordingId: RECORDING_ID,
			startMs: 80000,
			href: VALID_URL,
		});
		expect(canonicalRecordingHref({ recordingId: RECORDING_ID, startMs: 80000 })).toBe(VALID_URL);
	});

	test("flags all malformed site recording links so they never navigate externally", () => {
		for (const url of INVALID_URLS) {
			expect(isSiteRecordingLink(url), url).toBe(true);
			expect(parseRecordingLink(url), url).toBeNull();
		}
		for (const url of [
			"https://example.org/open/recording/mtg_0123456789ABCDEFGHJKMNPQRS/1000",
			"https://yonderbot.net.example/open/recording/mtg_0123456789ABCDEFGHJKMNPQRS/1000",
			"https://yonderbot.net/open/devices",
			"https://yonderbot.net/open/recordings",
			"/notes/meeting.md",
			`entity:${ENTITY_ID}`,
		]) {
			expect(isSiteRecordingLink(url), url).toBe(false);
		}
	});
});

describe("MessageContent recording references", () => {
	test.each([
		{ label: "person", fromPerson: true, enableReferences: false },
		{ label: "bot with references", fromPerson: false, enableReferences: true },
		{ label: "bot without references", fromPerson: false, enableReferences: false },
	])(
		"valid Markdown recording link is clickable in $label messages and keeps normal links unchanged",
		({ fromPerson, enableReferences }) => {
			const { links, open } = makeLinks();
			const body = `回顾 [预算片段](${VALID_URL}) 和 [官网](https://example.org)`;
			const { container } = renderWithProviders(
				<MessageContent body={body} fromPerson={fromPerson} enableReferences={enableReferences} />,
				links,
			);
			const button = screen.getByRole("button", { name: "预算片段" });
			expect(button.querySelector("svg")).toBeNull();
			fireEvent.click(button);
			expect(open).toHaveBeenCalledExactlyOnceWith({ recordingId: RECORDING_ID, startMs: 80000 });
			const external = container.querySelector('a[href="https://example.org"]');
			expect(external).toBeTruthy();
			expect(container.querySelector(`a[href="${VALID_URL}"]`)).toBeNull();
			if (!enableReferences) {
				expect(external?.className).toBe("message-content-link");
			}
		},
	);

	test("invalid site recording links and bare/streaming recording links never become external anchors", () => {
		const { links, open } = makeLinks();
		const body = [
			`[坏录音](${VALID_URL}?sig=secret)`,
			"[缺时间](https://yonderbot.net/open/recording/mtg_bad/100)",
			"[非法首位](https://yonderbot.net/open/recording/mtg_8123456789ABCDEFGHJKMNPQRS/100)",
			`[归一化路径](https://yonderbot.net/open/foo/../recording/${RECORDING_ID}/80000)`,
			VALID_URL,
		].join("\n\n");
		const { container, rerender } = renderWithProviders(<MessageContent body={body} fromPerson />, links);
		expect(container.querySelectorAll("a, button")).toHaveLength(0);
		expect(screen.getByText("坏录音")).toBeTruthy();
		expect(screen.getByText("缺时间")).toBeTruthy();
		expect(screen.getByText("非法首位")).toBeTruthy();
		expect(screen.getByText("归一化路径")).toBeTruthy();

		rerender(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<MemoryRouter>
					<ProductLinkContext value={links}>
						<MessageContent body={`[预算片段](${VALID_URL})`} streaming />
					</ProductLinkContext>
				</MemoryRouter>
			</I18nextProvider>,
		);
		expect(container.querySelectorAll("a, button")).toHaveLength(0);
		expect(open).not.toHaveBeenCalled();
	});
});

describe("MemoryMarkdown recording references", () => {
	test("opens recording references while preserving entity, entry, file and ordinary links", () => {
		const { links, open } = makeLinks();
		const onOpen = vi.fn();
		const onEntry = vi.fn();
		const file = {
			path: "/notes/review.md",
			title: "Review",
			kind: "note" as const,
			content: [
				`见 [预算片段](${VALID_URL})`,
				`[坏录音](${VALID_URL}?sig=token)`,
				`[刀哥](entity:${ENTITY_ID})`,
				"[某条记录](#memory-entry-123)",
				"[关联笔记](./other.md)",
				"[外部](https://example.org)",
			].join("\n\n"),
			links: ["/notes/other.md"],
			sources: [],
			updatedAt: "2026-12-21T00:00:00Z",
			updatedBy: "user",
			updatedByName: null,
			userEdited: false,
			draft: false,
			limit: { length: 10000, unit: "bytes" as const },
			visibility: "private" as const,
			version: 1,
		};
		const { container } = renderWithProviders(<MemoryMarkdown file={file} onOpen={onOpen} onEntry={onEntry} />, links);

		const recButton = screen.getByRole("button", { name: "预算片段" });
		expect(recButton.querySelector("svg")).toBeNull();
		fireEvent.click(recButton);
		expect(open).toHaveBeenCalledExactlyOnceWith({ recordingId: RECORDING_ID, startMs: 80000 });

		expect(container.querySelector('a[href*="yonderbot.net/open/recording"]')).toBeNull();
		expect(screen.getByText("坏录音")).toBeTruthy();
		expect(screen.getByRole("button", { name: "打开 刀哥" })).toBeTruthy();

		fireEvent.click(screen.getByRole("link", { name: "某条记录" }));
		expect(onEntry).toHaveBeenCalledExactlyOnceWith("123");

		fireEvent.click(screen.getByRole("button", { name: "关联笔记" }));
		expect(onOpen).toHaveBeenCalledExactlyOnceWith("/notes/other.md");

		expect(container.querySelector('a[href="https://example.org"]')).toBeTruthy();
	});
});

function Source() {
	const links = useProductLinks("/memory", undefined, (id) => (id === "cnv_1" ? "/ai" : undefined), null);
	return (
		<button type="button" onClick={() => links.open({ conversation: "cnv_1", message: "msg_1" }, "entry_1")}>
			Open source
		</button>
	);
}
test("timeline chat navigation preserves the originating experience for a single native Back", async () => {
	const router = createMemoryRouter([{ path: "*", element: <Source /> }], {
		initialEntries: [{ pathname: "/memory", hash: "#day", state: { detailHistory: { id: "pane", depth: 1 } } }],
	});
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<RouterProvider router={router} />
		</I18nextProvider>,
	);
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Open source" }));
	});
	expect(router.state.location).toMatchObject({
		pathname: "/ai",
		state: { fromTimeline: true, statusMessageId: "msg_1" },
	});
	await act(() => router.navigate(-1));
	expect(router.state.location).toMatchObject({
		pathname: "/memory",
		hash: "#day",
		state: { memoryEntry: "entry_1", detailHistory: { id: "pane", depth: 1 } },
	});
});

describe("EntryDrawer recording references", () => {
	test("renders recording references alongside entities and plain text, and blocks invalid links", () => {
		const { links, open } = makeLinks();
		const entry: MemoryEntry = {
			id: "entry_1",
			visibility: "private",
			weight: 1,
			size: "note",
			kind: "other",
			activity: null,
			at: "2026-12-21T10:00:00Z",
			endsAt: null,
			title: "周会记录",
			text: null,
			body: `[地点原话](https://yonderbot.net/open/chat/cnv_1/msg_1) 与 [刀哥](entity:${ENTITY_ID}) 回顾 [预算片段](${VALID_URL})，无效 [坏录音](${VALID_URL}#hash)，普通 [文字](https://example.org)`,
			place: null,
			media: [],
			mediaCount: 0,
			materials: [],
			tags: [],
			people: [],
			quote: null,
			links: [],
			sources: [
				{
					kind: "chat",
					title: "同一句话",
					count: 1,
					target: { type: "conversation", conversationId: "cnv_1", messageId: "msg_1" },
				},
				{
					kind: "chat",
					title: "讨论地点",
					count: 1,
					target: { type: "conversation", conversationId: "cnv_1", messageId: "msg_2" },
				},
			],
			deletable: false,
		};
		const actions = {
			open: null,
			flash: null,
			onToggle: vi.fn(),
			onPreview: vi.fn(),
			onSource: vi.fn(),
			onLink: vi.fn(),
			onDelete: vi.fn(),
			deleting: null,
			deleteError: null,
		};
		const { container } = renderWithProviders(<EntryDrawer entry={entry} actions={actions} />, links);

		const recButton = screen.getByRole("button", { name: "预算片段" });
		expect(recButton.querySelector("svg")).toBeNull();
		fireEvent.click(recButton);
		expect(open).toHaveBeenCalledExactlyOnceWith({ recordingId: RECORDING_ID, startMs: 80000 });
		expect(screen.queryByRole("button", { name: /同一句话/ })).toBeNull();
		for (const [name, message] of [
			[/地点原话/, "msg_1"],
			[/讨论地点/, "msg_2"],
		] as const) {
			open.mockClear();
			fireEvent.click(screen.getByRole("button", { name }));
			expect(open).toHaveBeenCalledExactlyOnceWith({ conversation: "cnv_1", message }, entry.id);
		}

		expect(screen.getByRole("button", { name: "打开 刀哥" })).toBeTruthy();
		expect(screen.getByText("坏录音")).toBeTruthy();
		expect(container.textContent).toContain("[文字](https://example.org)");
		expect(container.querySelector('a[href*="yonderbot.net/open/recording"]')).toBeNull();
	});
});

describe("ItemSessionTitle recording references", () => {
	test("renders recording references, blocks invalid links, and preserves raw title while editing", () => {
		const { links, open } = makeLinks();
		const title = `复盘 [预算片段](${VALID_URL}) [坏录音](https://yonderbot.net/open/recording/mtg_bad/10)`;
		const { container } = renderWithProviders(<ItemSessionTitle id="item_1" title={title} canRename />, links);

		const recButton = screen.getByRole("button", { name: "预算片段" });
		expect(recButton.querySelector("svg")).toBeNull();
		fireEvent.click(recButton);
		expect(open).toHaveBeenCalledExactlyOnceWith({ recordingId: RECORDING_ID, startMs: 80000 });
		expect(screen.getByText("坏录音")).toBeTruthy();
		expect(container.querySelector('a[href*="yonderbot.net/open/recording"]')).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "重命名事项" }));
		expect((screen.getByRole("textbox", { name: "重命名事项" }) as HTMLInputElement).value).toBe(title);
		fireEvent.click(screen.getByRole("button", { name: "取消" }));
		expect(screen.getByRole("button", { name: "预算片段" })).toBeTruthy();
	});
});

describe("recording reference context menu and fallback", () => {
	test("right-click copies full label or clean canonical link without signatures or sharing", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal("navigator", { clipboard: { writeText } });
		try {
			const { links, open } = makeLinks();
			const fullLabel = "这是一段非常非常长的产品评审录音片段标题";
			renderWithProviders(
				<AppNoticeProvider>
					<RecordingReference href={VALID_URL} label={fullLabel} />
				</AppNoticeProvider>,
				links,
			);
			const button = screen.getByRole("button");

			fireEvent.contextMenu(button);
			expect(screen.getByRole("menu")).toBeTruthy();
			const items = screen.getAllByRole("menuitem").map((node) => node.textContent);
			expect(items).toEqual(["打开", "复制 · 这是一段非常非常长的产品评审…", "复制链接"]);
			expect(screen.queryByRole("menuitem", { name: /转发|分享/u })).toBeNull();

			await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: /复制 ·/u })));
			expect(writeText).toHaveBeenLastCalledWith(fullLabel);

			fireEvent.contextMenu(button);
			await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "复制链接" })));
			expect(writeText).toHaveBeenLastCalledWith(VALID_URL);
			const status = screen.getByRole("status");
			expect(status).toHaveTextContent("已复制");
			expect(status.querySelector("svg")).toBeNull();

			fireEvent.contextMenu(button);
			fireEvent.click(screen.getByRole("menuitem", { name: "打开" }));
			expect(open).toHaveBeenCalledExactlyOnceWith({ recordingId: RECORDING_ID, startMs: 80000 });
		} finally {
			vi.unstubAllGlobals();
		}
	});

	test("touch long-press opens the same menu without triggering navigation or injecting select-text", () => {
		vi.useFakeTimers();
		try {
			const { links, open } = makeLinks();
			renderWithProviders(
				<div className="message-bubble">
					<div className="message-content">
						<RecordingReference href={VALID_URL} label="预算片段" wrap={false} />
					</div>
				</div>,
				links,
			);
			const button = screen.getByRole("button", { name: "预算片段" });
			fireEvent.pointerDown(button, { pointerType: "touch", button: 0, isPrimary: true, pointerId: 1 });
			act(() => vi.advanceTimersByTime(450));
			expect(screen.getByRole("menu")).toBeTruthy();
			expect(screen.queryByRole("menuitem", { name: "选取文字" })).toBeNull();
			expect(screen.getByRole("menuitem", { name: "复制链接" })).toBeTruthy();
			fireEvent.pointerUp(button, { pointerType: "touch", button: 0, isPrimary: true, pointerId: 1 });
			expect(open).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});

	test("falls back to inert text when ProductLinkContext is missing or rejects the link", () => {
		const { container, rerender } = renderWithProviders(<RecordingReference href={VALID_URL} label="预算片段" />, null);
		expect(container.querySelector("a, button")).toBeNull();
		expect(screen.getByText("预算片段")).toBeTruthy();

		rerender(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<MemoryRouter>
					<ProductLinkContext value={{ resolve: () => null, open: vi.fn() }}>
						<RecordingReference href={VALID_URL} label="预算片段" />
					</ProductLinkContext>
				</MemoryRouter>
			</I18nextProvider>,
		);
		expect(container.querySelector("a, button")).toBeNull();
		expect(screen.getByText("预算片段")).toBeTruthy();
	});
});
