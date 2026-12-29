// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, render, renderHook, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { AppNoticeProvider } from "../shared/notice.tsx";
import { RecordingTools, useRecordingWriter } from "./recording-context.tsx";

const save = vi.hoisted(() => vi.fn());
vi.mock("@yonder/ui-data", () => ({
	keys: { meetings: { liveScene: () => [] } },
	useApi: () => ({ addLiveMeetingNote: save }),
	useDataQueryClient: () => ({ setQueryData: vi.fn() }),
}));

test("an unconfirmed note can retry with the original ID, and saved feedback stays in its meeting", async () => {
	const i18n = createI18n("en");
	const { result, rerender } = renderHook((id) => useRecordingWriter(id, undefined, false), {
		initialProps: "first",
		wrapper: ({ children }) => (
			<I18nextProvider i18n={i18n}>
				<AppNoticeProvider>{children}</AppNoticeProvider>
			</I18nextProvider>
		),
	});
	const entry = { text: "note" };
	save.mockRejectedValueOnce(new Error("missing receipt")).mockResolvedValue({ id: "a" });
	await act(async () => {
		expect(await result.current.writer?.save(entry)).toBe(false);
	});
	expect(result.current.notice?.error).toBe(true);
	expect(screen.getByRole("status")).toBeEmptyDOMElement();
	await act(async () => {
		expect(await result.current.writer?.save(entry)).toBe(true);
	});
	expect(save.mock.calls[1]?.[1].clientNoteId).toBe(save.mock.calls[0]?.[1].clientNoteId);
	expect(result.current.notice).toBeUndefined();
	expect(screen.getByRole("status")).toHaveTextContent("Note saved");
	rerender("second");
	expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

test("quick notes keep line breaks and folded drafts, and save explicitly into the recording", async () => {
	const user = userEvent.setup();
	const write = vi.fn().mockResolvedValue(true);
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<RecordingTools writer={{ disabled: false, save: write }} end={null}>
				{null}
			</RecordingTools>
		</I18nextProvider>,
	);
	const pencil = screen.getByRole("button", { name: "随手记" });
	await user.click(pencil);
	expect(screen.getByRole("button", { name: "保存随手记" })).toHaveTextContent("保存");
	expect(screen.getByRole("textbox")).toHaveFocus();
	await user.keyboard("白板{Enter}周五");
	const fold = screen.getByRole("button", { name: "收起随手记" });
	expect(fold).toHaveTextContent("随手记");
	await user.click(fold);
	expect(pencil).toHaveFocus();
	await user.click(pencil);
	expect(screen.getByRole("textbox")).toHaveFocus();
	await user.keyboard("{Escape}");
	expect(pencil).toHaveFocus();
	expect(write).not.toHaveBeenCalled();
	expect(screen.queryByRole("textbox")).toBeNull();
	await user.click(pencil);
	expect(screen.getByRole("textbox")).toHaveValue("白板\n周五");
	await user.keyboard("{Control>}{Enter}{/Control}");
	expect(write).toHaveBeenCalledWith({ text: "白板\n周五" });
	expect(pencil).toHaveFocus();
	expect(screen.queryByRole("textbox")).toBeNull();
});
