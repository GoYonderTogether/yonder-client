// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { canShareNatively, shareNatively } from "./external-share.ts";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
	vi.unstubAllGlobals();
	invoke.mockReset();
});

test.each(["Android", "iPhone", "Macintosh"])(
	"mobile WebView %s opens the system sheet for text without Web Share",
	async (userAgent) => {
		vi.stubGlobal("__TAURI_INTERNALS__", {});
		vi.stubGlobal("navigator", { userAgent, maxTouchPoints: 5 });
		expect(canShareNatively()).toBe(true);
		const url = "https://yonderbot.net/i/sample";
		await shareNatively({ text: "邀请", url });
		expect(invoke).toHaveBeenCalledExactlyOnceWith("plugin:yonder-system-share|share_text", { text: `邀请\n${url}` });
	},
);

test("the mobile text bridge never silently drops files or retries a cancellation", async () => {
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	vi.stubGlobal("navigator", { userAgent: "Android" });
	await expect(shareNatively({ text: "图片", files: [new File(["file"], "x.png")] })).rejects.toThrow();
	const share = vi.fn().mockRejectedValue(new DOMException("cancelled", "AbortError"));
	vi.stubGlobal("navigator", { userAgent: "iPhone", share });
	await shareNatively({ text: "正文" });
	expect(share).toHaveBeenCalledOnce();
	expect(invoke).not.toHaveBeenCalled();
});

test("plain mobile browsers and desktop shells without Web Share do not offer the text bridge", () => {
	vi.stubGlobal("navigator", { userAgent: "Android" });
	expect(canShareNatively()).toBe(false);
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	vi.stubGlobal("navigator", { userAgent: "Macintosh", maxTouchPoints: 0 });
	expect(canShareNatively()).toBe(false);
});
