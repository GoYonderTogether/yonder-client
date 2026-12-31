// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CustomRecordView, Run } from "@yonder/protocol";
import { applyServerEvent, keys } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MessageSources } from "../message-sources.tsx";
import { ConnectorMessage, RecordTag } from "./record-source.tsx";

const account = vi.hoisted(() => ({ current: "owner" }));
const api = vi.hoisted(() => ({
	memoryRecord: vi.fn(),
	memoryRecords: vi.fn(),
	attachmentContent: vi.fn(),
	attachmentDownload: vi.fn(),
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useApi: () => api,
	usePerson: () => ({ id: account.current }),
}));
const row: CustomRecordView = {
	eventId: "mev_01KM0000000000000000000000",
	brand: "wechat",
	title: "Weekend",
	source: "custom:messages",
	direction: "incoming",
	occurredAt: "2026-11-16T01:00:00Z",
	text: "Preview",
	context: { preset: "group", thread: { id: "t", name: "Riders" }, sender: { id: "s", name: "Alice" } },
};
function show(record: CustomRecordView = row, shared = false) {
	const run = {
		id: "r",
		activity: [
			{
				label: "",
				memorySources: [
					{ title: "Source text", brand: record.brand, eventId: record.eventId, occurredAt: record.occurredAt },
				],
			},
		],
	} as Run;
	return render(
		<QueryClientProvider client={new QueryClient()}>
			<I18nextProvider i18n={createI18n("en")}>
				<MemoryRouter>
					{!shared && <RecordTag record={record} />}
					<MessageSources run={run} shared={shared} />
				</MemoryRouter>
			</I18nextProvider>
		</QueryClientProvider>,
	);
}

function citations(brand: string, title = "消息原文", shared = false, count = 1) {
	const client = new QueryClient();
	const run = {
		id: "r",
		activity: [
			{
				label: "",
				memorySources: Array.from({ length: count }, (_, i) => ({
					eventId: `record-${i}`,
					brand,
					occurredAt: row.occurredAt,
					title,
				})),
			},
		],
	} as Run;
	const view = render(
		<QueryClientProvider client={client}>
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<MemoryRouter>
					<MessageSources run={run} shared={shared} />
				</MemoryRouter>
			</I18nextProvider>
		</QueryClientProvider>,
	);
	return { client, ...view };
}

test("a report disambiguates same-thread placeholders with visible, plain text excerpts and rechecks on open", async () => {
	const record = {
		...row,
		brand: "codex-local",
		context: { preset: "assistant", thread: { id: "discussion", name: "周会" }, role: "assistant" },
	};
	api.memoryRecord.mockImplementation(async (eventId: string) => ({
		record: {
			...record,
			eventId,
			text:
				eventId === "record-0" ? "**提前**交付 [方案](https://example.org/share)" : "第二次讨论 https://example.org/",
		},
	}));
	const { client } = citations(record.brand, "消息原文", false, 2);
	const trigger = screen.getByRole("button", { name: "2 个来源" });
	expect(trigger.title).toBe("Codex 2");
	expect(trigger.querySelector("img")?.src).toContain("codex.png");
	expect(api.memoryRecord).not.toHaveBeenCalled();
	fireEvent.click(trigger);
	const first = await screen.findByText("提前交付 方案");
	await screen.findByText("第二次讨论");
	const list = screen.getByRole("list");
	expect(list).toHaveTextContent("Codex · 助手 · 周会");
	expect(first.closest("button")).toHaveAttribute("aria-description", expect.stringContaining("11月"));
	expect(list).not.toHaveTextContent(/https|消息原文|codex-local/);
	expect(api.memoryRecord).toHaveBeenCalledTimes(2);
	fireEvent.click(first);
	const dialog = await screen.findByRole("dialog");
	expect(await within(dialog).findByRole("img", { name: "Codex" })).toHaveAttribute(
		"src",
		expect.stringContaining("codex.png"),
	);
	expect(api.memoryRecord).toHaveBeenCalledTimes(3);
	expect(api.memoryRecord).toHaveBeenLastCalledWith("record-0", expect.anything());
	api.memoryRecord.mockRejectedValue(new Error("revoked"));
	act(() => applyServerEvent(client, { type: "connectors.changed", eventId: "revoked", at: row.occurredAt }));
	await waitFor(() => expect(screen.queryByText("提前交付 方案")).toBeNull());
	await within(dialog).findByText("这条记录暂时无法查看");
	expect(list).not.toHaveTextContent("第二次讨论");
});

test("only visible, unlabelled rows fetch an excerpt and closing the list cancels pending reads", async () => {
	const visible: (() => void)[] = [];
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			constructor(private readonly callback: IntersectionObserverCallback) {}
			observe(target: Element) {
				visible.push(() =>
					this.callback(
						[{ target, isIntersecting: true } as IntersectionObserverEntry],
						this as unknown as IntersectionObserver,
					),
				);
			}
			disconnect() {}
		},
	);
	api.memoryRecord.mockReturnValue(new Promise(() => {}));
	citations("wechat", "消息原文", false, 10);
	const trigger = screen.getByRole("button");
	fireEvent.click(trigger);
	expect(api.memoryRecord).not.toHaveBeenCalled();
	act(() => visible[4]?.());
	expect(api.memoryRecord).toHaveBeenCalledTimes(1);
	expect(api.memoryRecord).toHaveBeenCalledWith("record-4", expect.anything());
	expect(screen.getByText("加载中…").closest("button")).toHaveTextContent("微信");
	fireEvent.click(trigger);
	expect(api.memoryRecord.mock.calls[0]?.[1].aborted).toBe(true);
});

test("feed excerpts retain the author, cap long text and do not open external data", async () => {
	const brand = "xiaohongshu";
	api.memoryRecord.mockResolvedValue({
		record: {
			...row,
			brand,
			eventId: "record-0",
			text: "周末散步".repeat(100),
			context: {
				preset: "feed",
				sender: { id: "s", name: "小林" },
				link: { title: "本周活动", url: "https://example.org/week" },
			},
		},
	});
	citations(brand);
	fireEvent.click(screen.getByRole("button"));
	const item = await screen.findByRole("button", { name: /周末散步.*小红书 · 小林 · example.org/ });
	expect(item.querySelector(".message-sources-title")?.textContent?.length).toBeLessThan(100);
	expect(item.querySelector("a, img[src^='https:']")).toBeNull();
});

test("link records show the article title and destination inside an application citation", async () => {
	const brand = "hackernews";
	api.memoryRecord.mockResolvedValue({
		record: {
			...row,
			brand,
			eventId: "record-0",
			context: { preset: "link", link: { title: "文章标题", url: "https://news.example.org/a?private=value" } },
		},
	});
	citations(brand, "来源记录");
	fireEvent.click(screen.getByRole("button"));
	const item = await screen.findByRole("button", { name: /文章标题.*Hacker News.*news.example.org/ });
	expect(item).not.toHaveTextContent("private");
	expect(screen.queryByRole("link")).toBeNull();
	fireEvent.click(item);
	expect(await screen.findByRole("link")).toHaveAttribute("href", "https://news.example.org/a?private=value");
});

test.each([
	["xiaohongshu", "小红书"],
	["codex-local-other", "连接器记录"],
])("readable %s references use a verified app or neutral record identity without a lookup", (brand, label) => {
	citations(brand, "**首次**试读");
	const trigger = screen.getByRole("button");
	expect(trigger.title).toBe(`${label} 1`);
	fireEvent.click(trigger);
	const item = screen.getByRole("button", { name: new RegExp(`首次试读.*${label}`) });
	expect(item.querySelector(".lucide-globe")).toBeNull();
	if (brand === "codex-local-other") expect(item.querySelector("img")).toBeNull();
	expect(api.memoryRecord).not.toHaveBeenCalled();
});

test("shared or mismatched connector citations never disclose a preview", async () => {
	const shared = citations("wechat", "消息原文", true);
	expect(shared.container).toBeEmptyDOMElement();
	expect(api.memoryRecord).not.toHaveBeenCalled();
	shared.unmount();
	citations("feishu");
	api.memoryRecord.mockResolvedValue({ record: { ...row, eventId: "record-0" } });
	fireEvent.click(screen.getByRole("button"));
	await screen.findByText("这条记录暂时无法查看");
	expect(screen.queryByText("Preview")).toBeNull();
});
beforeEach(() => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
			unobserve() {}
		},
	);
});
afterEach(() => {
	account.current = "owner";
	vi.resetAllMocks();
	vi.unstubAllGlobals();
});
test.each([row.brand, "qq"])(
	"feed references use the source-neutral post label and open the exact %s event",
	async (brand) => {
		const record: CustomRecordView = { ...row, brand, context: { preset: "feed", sender: { id: "s", name: "Alice" } } };
		api.memoryRecord.mockResolvedValue({ record: { ...record, text: "Original post" } });
		show(record);
		fireEvent.click(screen.getByText("Post · Alice"));
		await screen.findByText("Original post");
		expect(api.memoryRecord).toHaveBeenCalledWith(record.eventId, expect.anything());
	},
);
test("open an exact timeline citation and read only its group or person", async () => {
	api.memoryRecord.mockImplementation(async (eventId: string) => ({ record: { ...row, eventId, text: "Original" } }));
	api.memoryRecords.mockResolvedValue({ records: [{ ...row, eventId: "related", text: "Related" }] });
	show();
	fireEvent.click(screen.getByRole("button", { name: /Riders.*Alice/ }));
	await screen.findByText("Original");
	expect(api.memoryRecord).toHaveBeenCalledWith(row.eventId, expect.anything());
	fireEvent.click(screen.getByRole("button", { name: "Riders" }));
	const related = await screen.findByText("Related");
	expect(api.memoryRecords).toHaveBeenCalledWith({ threadId: "t", before: row.eventId }, expect.anything());
	const original = screen.getByRole("button", { name: "View original" });
	expect(related.closest(".message-content")?.textContent).toBe("Related");
	expect(original.closest(".message-bubble")).toBeNull();
	expect(related.closest("li")?.querySelector(".tl-line-who span")?.textContent).toBe("Alice");
	fireEvent.click(original);
	await screen.findByText("Original");
	expect(screen.queryByRole("button", { name: "View original" })).toBeNull();
	expect(api.memoryRecord).toHaveBeenLastCalledWith("related", expect.anything());
});
test("a revoked chat reference rechecks access and never substitutes a cached preview", async () => {
	api.memoryRecord.mockRejectedValue(new Error("not_found"));
	const view = show();
	fireEvent.click(view.container.querySelector(".message-sources-trigger") as HTMLElement);
	fireEvent.click(screen.getByText("Source text"));
	await screen.findByText("This record is unavailable");
	expect(api.memoryRecord).toHaveBeenCalledWith(row.eventId, expect.anything());
	expect(screen.queryByText("Preview")).toBeNull();
});
test("shared answers exclude private connector references", () => {
	const view = show(row, true);
	expect(view.container.textContent).toBe("");
});
test("count zero is meaningful and links or avatars never initiate requests to remote origins", async () => {
	const view = show({
		...row,
		context: {
			preset: "feed",
			sender: { id: "a", name: "Alice", avatar: "https://example.com/private" },
			link: { title: "Route", url: "https://127.0.0.1/admin", image: "file:///private", views: 0 },
		},
	});
	await waitFor(() => expect(screen.getByText("0 views")).toBeVisible());
	expect(view.container.querySelector("a")).toBeNull();
	expect(api.attachmentContent).not.toHaveBeenCalled();
	expect(api.attachmentDownload).not.toHaveBeenCalled();
});

function showOriginal(client = new QueryClient()) {
	return render(
		<QueryClientProvider client={client}>
			<I18nextProvider i18n={createI18n("en")}>
				<MemoryRouter>
					<ConnectorMessage eventId={row.eventId} source={row.source} threadId="t" />
				</MemoryRouter>
			</I18nextProvider>
		</QueryClientProvider>,
	);
}
test.each([
	["Riders", { threadId: "t", before: row.eventId }],
	["Alice", { senderId: "s" }],
] as const)("recall opens the original and scopes directly to %s", async (person, scope) => {
	api.memoryRecord.mockResolvedValue({ record: { ...row, text: "**unchanged**\n[plain](https://example.org)" } });
	api.memoryRecords.mockResolvedValue({ records: [{ ...row, eventId: "related", text: "Related turn" }] });
	showOriginal();
	await screen.findByText(/\*\*unchanged\*\*/);
	expect(screen.queryByRole("link")).toBeNull();
	expect(api.memoryRecord).toHaveBeenCalledTimes(1);
	expect(api.memoryRecords).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: person }));
	await screen.findByText("Related turn");
	expect(api.memoryRecords).toHaveBeenCalledWith(scope, expect.anything());
});
test("an untyped message exposes the verified thread but no invented speaker", async () => {
	api.memoryRecord.mockResolvedValue({
		record: { ...row, context: { preset: "message", thread: { id: "t", name: "Unnamed thread" } } },
	});
	showOriginal();
	await screen.findByRole("button", { name: "Unnamed thread" });
	expect(screen.queryByText("Alice")).toBeNull();
	expect(screen.getAllByRole("button")).toHaveLength(2);
});
test.each([
	null,
	{ ...row, source: "custom:different" },
	{ ...row, eventId: "different" },
	{ ...row, context: { preset: "message", thread: { id: "other", name: "Same" } } },
])("recall cannot substitute a withdrawn or mismatched record", async (record) => {
	if (record) api.memoryRecord.mockResolvedValue({ record });
	else api.memoryRecord.mockRejectedValue(new Error("revoked"));
	showOriginal();
	await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/unavailable|cannot|no longer/i));
	expect(screen.queryByText("Preview")).toBeNull();
	expect(screen.queryByRole("button")).toBeNull();
});
test("same-name thread and speaker are two distinct actions with an independent source title", async () => {
	api.memoryRecord.mockResolvedValue({
		record: {
			...row,
			context: { preset: "direct", thread: { id: "t", name: "Alice" }, sender: { id: "s", name: "Alice" } },
		},
	});
	showOriginal();
	await screen.findByRole("button", { name: "Alice" });
	expect(screen.getByRole("button", { name: "Messages from this person" })).toBeVisible();
	expect(screen.getByRole("heading", { name: row.title })).toBeVisible();
});

test.each(["connectors.changed", "devices.changed"] as const)(
	"%s hides an open original and its conversation before an access recheck completes",
	async (type) => {
		const client = new QueryClient();
		let deny!: () => void;
		const recheck = new Promise<never>((_, reject) => {
			deny = () => reject(new Error("withdrawn"));
		});
		api.memoryRecord
			.mockResolvedValueOnce({ record: row })
			.mockResolvedValueOnce({ record: row })
			.mockReturnValue(recheck);
		api.memoryRecords
			.mockResolvedValueOnce({ records: [{ ...row, eventId: "reply", text: "Private reply" }] })
			.mockReturnValue(recheck);
		showOriginal(client);
		fireEvent.click(await screen.findByRole("button", { name: "Riders" }));
		await screen.findByText("Private reply");
		act(() =>
			applyServerEvent(client, { type: "memory.changed", eventId: "new", at: row.occurredAt, dates: ["2026-11-16"] }),
		);
		expect(api.memoryRecord).toHaveBeenCalledTimes(2);
		expect(api.memoryRecords).toHaveBeenCalledTimes(1);
		act(() => applyServerEvent(client, { type, eventId: "changed", at: "2026-11-16T01:00:00Z" }));
		await waitFor(() => {
			expect(screen.queryByText("Preview")).toBeNull();
			expect(screen.queryByText("Private reply")).toBeNull();
		});
		deny();
		await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/unavailable|cannot|no longer/i));
		expect(api.memoryRecord).toHaveBeenCalledTimes(4);
		expect(api.memoryRecords).toHaveBeenCalledTimes(2);
	},
);

const earlier = { ...row, eventId: "older", text: "Earlier in this chat" };
const latest = { ...row, eventId: "latest", text: "Newest message", occurredAt: "2026-12-16T01:00:00Z" };
const lineTexts = () =>
	Array.from(document.querySelectorAll(".tl-drawer-lines .message-content"), (el) => el.textContent);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

test("the first conversation page rechecks the quote and requests earlier rows in parallel, even with a warm cache", async () => {
	const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
	const scope = { threadId: "t", source: row.source };
	client.setQueryData(keys.memory.evidence("owner", row.eventId, scope), {
		pages: [{ records: [{ ...row, text: "Stale quote" }] }],
		pageParams: [undefined],
	});
	let finish!: (data: { record: CustomRecordView }) => void;
	api.memoryRecord.mockResolvedValueOnce({ record: row }).mockReturnValueOnce(
		new Promise((resolve) => {
			finish = resolve;
		}),
	);
	api.memoryRecords.mockResolvedValue({ records: [earlier] });
	showOriginal(client);
	fireEvent.click(await screen.findByRole("button", { name: "Riders" }));
	await waitFor(() => expect(api.memoryRecord).toHaveBeenCalledTimes(2));
	expect(api.memoryRecords).toHaveBeenCalledWith({ threadId: "t", before: row.eventId }, expect.anything());
	expect(lineTexts()).toEqual([]);
	await act(async () => finish({ record: { ...row, text: "Verified original" } }));
	await screen.findByText(earlier.text);
	expect(lineTexts()).toEqual(["Verified original", earlier.text]);
});

test("an old, same-second quote comes first, pagination never duplicates it, and latest is opt-in", async () => {
	api.memoryRecord.mockResolvedValue({ record: row });
	api.memoryRecords
		.mockResolvedValueOnce({ records: [earlier], nextBefore: earlier.eventId })
		.mockResolvedValueOnce({ records: [earlier, { ...row, eventId: "prior", text: "One more" }] })
		.mockResolvedValueOnce({ records: [latest] });
	showOriginal();
	fireEvent.click(await screen.findByRole("button", { name: "Riders" }));
	await screen.findByText(earlier.text);
	expect(lineTexts()).toEqual([row.text, earlier.text]);
	expect(document.querySelector(".tl-drawer-lines li")?.getAttribute("aria-current")).toBe("true");
	press("Earlier messages");
	await screen.findByText("One more");
	expect(api.memoryRecords).toHaveBeenLastCalledWith({ threadId: "t", before: earlier.eventId }, expect.anything());
	expect(lineTexts()).toEqual([row.text, earlier.text, "One more"]);
	expect(api.memoryRecord).toHaveBeenCalledTimes(2);
	press("Latest messages");
	await screen.findByText(latest.text);
	expect(api.memoryRecords).toHaveBeenLastCalledWith({ threadId: "t" }, expect.anything());
	expect(lineTexts()).toEqual([latest.text]);
	press("Back to original");
	await waitFor(() => expect(lineTexts()).toEqual([row.text]));
	expect(api.memoryRecord).toHaveBeenLastCalledWith(row.eventId, expect.anything());
});

test("a message selected inside a different conversation page becomes the new starting point, including at the oldest row", async () => {
	api.memoryRecord.mockImplementation(async (id: string) => ({ record: id === row.eventId ? row : earlier }));
	api.memoryRecords.mockResolvedValueOnce({ records: [earlier] }).mockResolvedValueOnce({ records: [] });
	show();
	fireEvent.click(screen.getByRole("button", { name: /Riders.*Alice/ }));
	await screen.findByText(row.text);
	press("Riders");
	const line = await screen.findByText(earlier.text);
	const item = line.closest("li");
	if (!item) throw new Error("Missing message");
	fireEvent.click(within(item).getByRole("button", { name: "View original" }));
	await screen.findByRole("button", { name: "Riders" });
	press("Riders");
	await screen.findByRole("button", { name: "Latest messages" });
	expect(api.memoryRecords).toHaveBeenLastCalledWith({ threadId: "t", before: earlier.eventId }, expect.anything());
	expect(lineTexts()).toEqual([earlier.text]);
	expect(screen.queryByRole("button", { name: "Earlier messages" })).toBeNull();
});

test.each(["withdrawn", "wrong id", "same name", "different source", "other page"] as const)(
	"a thread never shows partial results after a failed recheck: %s",
	async (reason) => {
		const mismatched = { ...row, context: { ...row.context, thread: { id: "other", name: "Riders" } } };
		api.memoryRecord.mockResolvedValueOnce({ record: row });
		if (reason === "withdrawn") api.memoryRecord.mockRejectedValue(new Error("not_found"));
		else
			api.memoryRecord.mockResolvedValue({
				record:
					reason === "different source"
						? { ...row, source: "custom:another" }
						: reason === "same name"
							? mismatched
							: reason === "wrong id"
								? earlier
								: row,
			});
		api.memoryRecords.mockResolvedValue({ records: [reason === "other page" ? mismatched : earlier] });
		showOriginal();
		fireEvent.click(await screen.findByRole("button", { name: "Riders" }));
		await screen.findByText("This record is unavailable");
		expect(lineTexts()).toEqual([]);
		expect(screen.queryByRole("button", { name: "Latest messages" })).toBeNull();
	},
);

test("switching accounts hides both the selected message and previous pages", async () => {
	api.memoryRecord.mockResolvedValue({ record: row });
	api.memoryRecords.mockResolvedValue({ records: [earlier] });
	const client = new QueryClient();
	const view = showOriginal(client);
	fireEvent.click(await screen.findByRole("button", { name: "Riders" }));
	await screen.findByText(earlier.text);
	account.current = "other";
	api.memoryRecord.mockRejectedValue(new Error("revoked"));
	view.rerender(
		<QueryClientProvider client={client}>
			<I18nextProvider i18n={createI18n("en")}>
				<MemoryRouter>
					<ConnectorMessage eventId={row.eventId} source={row.source} threadId="t" />
				</MemoryRouter>
			</I18nextProvider>
		</QueryClientProvider>,
	);
	expect(lineTexts()).toEqual([]);
	expect(screen.queryByText(row.text)).toBeNull();
	await screen.findByText("This record is unavailable");
});
