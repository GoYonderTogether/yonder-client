import type { CustomConnectorEventInput } from "@yonder/protocol";
import { expect, test, vi } from "vitest";
import { prepareRecordImages } from "./custom-record-images.ts";

const connection = "con_01KM0000000000000000000000";
const id = "att_01KM0000000000000000000000";
const pixel = {
	mimeType: "image/png",
	base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=",
};
const page = (value: unknown) =>
	[
		{ context: { preset: "link", sender: { avatar: value }, thread: { avatar: value }, link: { image: value } } },
	] as CustomConnectorEventInput[];
const signal = new AbortController().signal;
test("retries use a stable connector-bound nonce and the wire carries only attachment IDs", async () => {
	const upload = vi.fn().mockResolvedValue({ id, kind: "image" });
	for (let run = 0; run < 2; run++) {
		const events = page(pixel);
		await prepareRecordImages(connection, events, upload, signal);
		expect(events).toEqual(page(id));
	}
	expect(upload).toHaveBeenCalledTimes(2);
	expect(upload.mock.calls[0]?.[1]).toMatch(/^record:con_[A-Z0-9]{26}:[0-9a-f]{64}$/u);
	expect(upload.mock.calls[0]?.[1]).toBe(upload.mock.calls[1]?.[1]);
	expect(upload.mock.calls[0]?.[0].type).toBe("image/png");
});
test("a failed image upload or untrusted reference cannot produce a record batch", async () => {
	const upload = vi.fn().mockRejectedValue(new Error("offline"));
	for (const invalid of [
		"file:///private",
		"https://localhost/a.jpg",
		{ ...pixel, mimeType: "image/svg+xml" },
		{ ...pixel, base64: "a".repeat(44000) },
	]) {
		await expect(prepareRecordImages(connection, page(invalid), upload, signal)).rejects.toThrow();
	}
	expect(upload).not.toHaveBeenCalled();
	await expect(prepareRecordImages(connection, page(pixel), upload, signal)).rejects.toThrow("offline");
});
