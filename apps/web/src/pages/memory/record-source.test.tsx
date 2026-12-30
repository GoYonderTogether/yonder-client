// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CustomRecordView, Run } from "@yonder/protocol";
import { applyServerEvent } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { MessageSources } from "../message-sources.tsx";
import { ConnectorMessage, RecordTag } from "./record-source.tsx";

const api = vi.hoisted(() => ({
	memoryRecord: vi.fn(),
	memoryRecords: vi.fn(),
	attachmentContent: vi.fn(),
	attachmentDownload: vi.fn(),
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useApi: () => api,
	usePerson: () => ({ id: "owner" }),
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
afterEach(() => {
	vi.clearAllMocks();
	vi.unstubAllGlobals();
});
test("open an exact timeline citation and read only its group or person", async () => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
			unobserve() {}
		},
	);
	api.memoryRecord.mockResolvedValue({ record: { ...row, text: "Original" } });
	api.memoryRecords.mockResolvedValue({ records: [{ ...row, eventId: "related", text: "Related" }] });
	show();
	fireEvent.click(screen.getByRole("button", { name: /Riders.*Alice/ }));
	await screen.findByText("Original");
	expect(api.memoryRecord).toHaveBeenCalledWith(row.eventId, expect.anything());
	fireEvent.click(screen.getByRole("button", { name: "Riders" }));
	const related = await screen.findByText("Related");
	expect(api.memoryRecords).toHaveBeenCalledWith({ threadId: "t" }, expect.anything());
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
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
			unobserve() {}
		},
	);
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
	["Riders", { threadId: "t" }],
	["Alice", { senderId: "s" }],
] as const)("recall opens the original and scopes directly to %s", async (person, scope) => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
			unobserve() {}
		},
	);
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
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
				unobserve() {}
			},
		);
		const client = new QueryClient();
		let deny!: () => void;
		const recheck = new Promise<never>((_, reject) => {
			deny = () => reject(new Error("withdrawn"));
		});
		api.memoryRecord.mockResolvedValueOnce({ record: row }).mockReturnValue(recheck);
		api.memoryRecords
			.mockResolvedValueOnce({ records: [{ ...row, eventId: "reply", text: "Private reply" }] })
			.mockReturnValue(recheck);
		showOriginal(client);
		fireEvent.click(await screen.findByRole("button", { name: "Riders" }));
		await screen.findByText("Private reply");
		act(() =>
			applyServerEvent(client, { type: "memory.changed", eventId: "new", at: row.occurredAt, dates: ["2026-11-16"] }),
		);
		expect(api.memoryRecord).toHaveBeenCalledTimes(1);
		expect(api.memoryRecords).toHaveBeenCalledTimes(1);
		act(() => applyServerEvent(client, { type, eventId: "changed", at: "2026-11-16T01:00:00Z" }));
		await waitFor(() => {
			expect(screen.queryByText("Preview")).toBeNull();
			expect(screen.queryByText("Private reply")).toBeNull();
		});
		deny();
		await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/unavailable|cannot|no longer/i));
		expect(api.memoryRecord).toHaveBeenCalledTimes(2);
	},
);
