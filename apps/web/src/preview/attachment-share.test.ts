// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { downloadAttachment } from "./attachment-preview.tsx";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it("shares the original file on mobile and never downloads a copy after cancellation", async () => {
	const share = vi.fn().mockRejectedValue(new DOMException("cancelled", "AbortError"));
	vi.stubGlobal("navigator", { userAgent: "iPhone", canShare: () => true, share });
	const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
	const fetch = vi.fn();
	vi.stubGlobal("fetch", fetch);
	const file = { name: "notes.txt", mimeType: "text/plain", blob: new Blob(["abc"]) };
	downloadAttachment(file);
	await vi.waitFor(() => expect(share).toHaveBeenCalledOnce());
	const sent = share.mock.calls[0]?.[0].files[0];
	expect(sent).toMatchObject({ name: file.name, type: file.mimeType, size: file.blob.size });
	expect(download).not.toHaveBeenCalled();
	expect(fetch).not.toHaveBeenCalled();
});
