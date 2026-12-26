// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useVerifiedPreview } from "./use-verified-preview.ts";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./native-remote-file.ts", () => ({ isNativeIosViewerSupported: () => true }));

afterEach(() => {
	vi.unstubAllGlobals();
	invoke.mockReset();
});

test.each(["财务.pptx", "video.mp4"])(
	"verified %s waits for checks, does not reopen on refocus, and allows manual reopen",
	async (name) => {
		vi.stubGlobal("Blob", NodeBlob);
		const file = { name, sha256: "a".repeat(64), blob: new Blob(["PK\x03\x04sample"]) };
		invoke.mockResolvedValue(true);
		const { result, rerender, unmount } = renderHook((ready: boolean) => useVerifiedPreview(file, ready), {
			initialProps: false,
		});
		expect(invoke).not.toHaveBeenCalled();
		rerender(true);
		await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
		expect(invoke.mock.calls[0]?.[0]).toBe("native_open_verified_preview");
		const bytes = invoke.mock.calls[0]?.[1] as ArrayBuffer;
		expect(new TextDecoder().decode(bytes)).toEqual(`${JSON.stringify([file.name, file.sha256])}\nPK\x03\x04sample`);
		rerender(false);
		rerender(true);
		expect(invoke).toHaveBeenCalledTimes(1);
		await act(async () => result.current?.open());
		expect(invoke).toHaveBeenCalledTimes(2);
		unmount();
	},
);

test("unsupported and oversized files remain in the original reader", () => {
	const { result, rerender, unmount } = renderHook(
		(name: string) =>
			useVerifiedPreview(
				{ name, sha256: "a".repeat(64), blob: { size: name.startsWith("huge") ? 21 * 1024 * 1024 : 3 } as Blob },
				true,
			),
		{ initialProps: "note.md" },
	);
	expect(result.current).toBeUndefined();
	rerender("book.xlsx");
	expect(result.current).toBeUndefined();
	rerender("huge.xls");
	expect(result.current).toBeUndefined();
	expect(invoke).not.toHaveBeenCalled();
	unmount();
});
