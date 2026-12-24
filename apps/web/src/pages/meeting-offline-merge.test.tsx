// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { MeetingOfflineMerge } from "./meeting-offline-merge.tsx";

const mutate = vi.fn();
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useMeetingOfflineMerge: () => ({ mutate, reset: vi.fn() }),
}));
const originals = ["a", "b"].map((id) => ({ id, title: id, startedAt: 1000, durationMs: 12000 }));
const pair = { pairId: "pair", state: "merged" as const, originals, mergedId: "both", canTranscribe: true };
const i18n = createI18n("zh-CN");
const open = vi.fn();
function show(id: string, status: "completed" | "transcribing" = "completed") {
	return (
		<I18nextProvider i18n={i18n}>
			<MeetingOfflineMerge meeting={{ id, status, offlineMerge: pair }} onOpen={open} />
		</I18nextProvider>
	);
}
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});
test("only the merged recording offers opt-in transcription, never while already running", () => {
	const view = render(show("a"));
	expect(screen.queryByText("转写合并录音")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /^原录音 2/ }));
	expect(open).toHaveBeenCalledWith("b", "b");
	fireEvent.click(screen.getByText("查看合并版"));
	expect(open).toHaveBeenCalledWith("both", "合并录音");
	view.rerender(show("both"));
	expect(mutate).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("转写合并录音"));
	expect(mutate).toHaveBeenCalledWith("transcribe");
	view.rerender(show("both", "transcribing"));
	expect(screen.queryByText("转写合并录音")).toBeNull();
});
test("native reader undo can be cancelled and only returns to the original after success", () => {
	render(show("both"));
	fireEvent.click(screen.getByText("撤销合并"));
	fireEvent.click(screen.getByText("取消"));
	expect(mutate).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("撤销合并"));
	mutate.mockImplementationOnce((_action, options) => options.onSuccess({ ok: true }));
	fireEvent.click(screen.getByText("确认撤销"));
	expect(mutate).toHaveBeenCalledWith("undo", expect.anything());
	expect(open).toHaveBeenCalledWith("a", "a");
});
