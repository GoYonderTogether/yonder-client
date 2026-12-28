// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CustomRecordView, Run } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { MessageSources } from "../message-sources.tsx";
import { RecordTag } from "./record-source.tsx";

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
	await screen.findByText("Related");
	expect(api.memoryRecords).toHaveBeenCalledWith({ threadId: "t" }, expect.anything());
	fireEvent.click(screen.getByRole("button", { name: "View original" }));
	await screen.findByText("Original");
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
