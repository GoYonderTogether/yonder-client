// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SharePage } from "./mount-share.tsx";

const code = "0123456789abcdef".repeat(2);
const text = "<img src='https://outside.invalid'>\n**不要自动发**";
const share = { code, text, expiresAt: "2030-01-01T00:00:00.000Z", kind: "messages" };
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

it("renders selected text literally without cookies, chat commands or an implicit copy", async () => {
	const fetch = vi.fn().mockResolvedValue(Response.json(share));
	const writeText = vi.fn().mockResolvedValue(undefined);
	vi.stubGlobal("fetch", fetch);
	vi.stubGlobal("navigator", { clipboard: { writeText } });
	const { container } = render(<SharePage code={code} en={false} />);
	await screen.findByText("聊天记录");
	expect(container.querySelector("article p")?.textContent).toBe(text);
	expect(container.querySelector("article img")).toBeNull();
	expect(fetch).toHaveBeenCalledExactlyOnceWith(
		`/v1/links/${code}`,
		expect.objectContaining({ cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" }),
	);
	expect(writeText).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "复制全文" }));
	await screen.findByText("已复制");
	expect(writeText).toHaveBeenCalledExactlyOnceWith(text);
	for (const href of ["/login", "/download"])
		expect(container.querySelector(`a[href="${href}"][target="_blank"][rel*="noreferrer"]`)).toBeTruthy();
	expect(fetch).toHaveBeenCalledTimes(1);
});

it("clears cached content on pagehide and checks a restored page against the server", async () => {
	const fetch = vi
		.fn()
		.mockResolvedValueOnce(Response.json(share))
		.mockResolvedValueOnce(new Response(null, { status: 404 }));
	vi.stubGlobal("fetch", fetch);
	render(<SharePage code={code} en={false} />);
	await screen.findByText("聊天记录");
	act(() => {
		window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
	});
	expect(screen.queryByText(/不要自动发/)).toBeNull();
	act(() => {
		window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
	});
	await screen.findByText(/失效/);
	expect(fetch).toHaveBeenCalledTimes(2);
	expect(screen.queryByText(/不要自动发/)).toBeNull();
});

it("keeps transient errors distinct from expired links", async () => {
	vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
	render(<SharePage code={code} en={true} />);
	await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Refresh/));
	expect(screen.queryByRole("button")).toBeNull();
});

it("does not request a missing or malformed code", () => {
	const fetch = vi.fn();
	vi.stubGlobal("fetch", fetch);
	render(<SharePage code={undefined} en={false} />);
	expect(screen.getByRole("status").textContent).toMatch(/失效/);
	expect(fetch).not.toHaveBeenCalled();
});
