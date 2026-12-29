// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { fitsWechat, type ShareContent } from "../../lib/external-share.ts";
import { ShareActions } from "./share-actions.tsx";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	invoke.mockReset();
});

function show(content: ShareContent) {
	const onFailure = vi.fn();
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<ShareActions content={content} disabled={false} onBusy={vi.fn()} onFailure={onFailure} />
		</I18nextProvider>,
	);
	return onFailure;
}

test.each([
	["微信好友", "session", { text: "邀请", url: "https://yonderbot.net/i/abc_123" }],
	["朋友圈", "timeline", { text: "正文" }],
] as const)("opens %s only after a click", async (label, scene, content) => {
	invoke.mockResolvedValueOnce(true);
	const failure = show(content);
	const target = await screen.findByText(label);
	expect(invoke).toHaveBeenCalledExactlyOnceWith("plugin:yonder-wechat|available");
	fireEvent.click(target);
	await waitFor(() =>
		expect(invoke).toHaveBeenCalledWith("plugin:yonder-wechat|share", { scene, url: null, ...content }),
	);
	expect(failure).not.toHaveBeenCalled();
});

test("missing plugin leaves system sharing available and cancellation is quiet", async () => {
	invoke.mockRejectedValueOnce(new Error("missing"));
	const share = vi.fn().mockRejectedValue(new DOMException("cancelled", "AbortError"));
	vi.stubGlobal("navigator", { share });
	const failure = show({ text: "正文" });
	await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
	expect(screen.queryByText("朋友圈")).toBeNull();
	fireEvent.click(screen.getByText("系统分享"));
	await waitFor(() => expect(share).toHaveBeenCalledExactlyOnceWith({ text: "正文" }));
	expect(failure).not.toHaveBeenCalled();
});

test("a rejected handoff is not retried through another destination", async () => {
	invoke.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error("rejected"));
	const share = vi.fn();
	vi.stubGlobal("navigator", { share });
	const failure = show({ text: "正文" });
	fireEvent.click(await screen.findByText("微信好友"));
	await waitFor(() => expect(failure).toHaveBeenCalledOnce());
	expect(share).not.toHaveBeenCalled();
});

test("uses the native UTF-8 and invitation link limits without truncating", () => {
	expect(fitsWechat({ text: "字".repeat(3413) })).toBe(true);
	expect(fitsWechat({ text: "字".repeat(3414) })).toBe(false);
	expect(fitsWechat({ text: "邀请", url: "https://other.example/i/abc" })).toBe(false);
	expect(fitsWechat({ text: "字".repeat(171), url: "https://yonderbot.net/i/abc" })).toBe(false);
});

test("permits canonical public content links only", () => {
	const url = "https://yonderbot.net/s/abcdef0123456789abcdef0123456789";
	expect(fitsWechat({ text: "分享", url })).toBe(true);
	for (const invalid of [
		url.slice(0, -1),
		url.toUpperCase(),
		`${url}/more`,
		`${url}?ticket=x`,
		`${url}#x`,
		url.replace(".net/", ".net.example/"),
	]) {
		expect(fitsWechat({ text: "分享", url: invalid })).toBe(false);
	}
});
