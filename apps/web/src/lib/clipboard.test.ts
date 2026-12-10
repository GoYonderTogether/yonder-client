import { expect, test } from "vitest";
import { copyText } from "./clipboard.ts";

function stubClipboard(value: Partial<Clipboard> | undefined) {
	Object.defineProperty(navigator, "clipboard", { value, configurable: true });
}

test("copies through the async clipboard and reports success", async () => {
	const writeText = async () => {};
	stubClipboard({ writeText });
	expect(await copyText("复制这段")).toBe(true);
});

test("a refused write is a failure, not a thrown error", async () => {
	stubClipboard({
		writeText: async () => {
			throw new DOMException("blocked", "NotAllowedError");
		},
	});
	expect(await copyText("x")).toBe(false);
});

test("an engine without the clipboard API fails instead of crashing", async () => {
	stubClipboard(undefined);
	expect(await copyText("x")).toBe(false);
	stubClipboard({});
	expect(await copyText("x")).toBe(false);
});
