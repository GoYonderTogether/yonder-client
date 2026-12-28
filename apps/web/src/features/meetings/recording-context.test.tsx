// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, renderHook, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { AppNoticeProvider } from "../shared/notice.tsx";
import { useRecordingWriter } from "./recording-context.tsx";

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
