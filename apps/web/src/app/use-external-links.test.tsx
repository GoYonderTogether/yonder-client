// @vitest-environment jsdom
import { fireEvent, render, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { MessageContent } from "../pages/message-content.tsx";
import { MessageSources } from "../pages/message-sources.tsx";
import { useExternalLinks } from "./use-desktop-link-preview.tsx";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const url = "https://example.com/path?a=1&b=2#part";
const preview = vi.fn();

function Chat() {
	useExternalLinks(preview);
	return (
		<>
			<MessageContent body={url} />
			<MessageSources
				run={{
					id: "r",
					conversationId: "c",
					messageId: "m",
					userMessageId: "u",
					status: "running",
					activity: [{ label: "search", sources: [{ title: "Source", url }] }],
				}}
			/>
			<a href="#internal">Internal</a>
			<a href="https://user@example.com/">Credentials</a>
			<a href={url} onClick={(event) => event.preventDefault()}>
				Handled
			</a>
		</>
	);
}

function setup() {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<Chat />
		</I18nextProvider>,
	);
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

test.each(["iPhone", "Android"])("%s shell sends text and citation links to the browser exactly once", async (ua) => {
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(ua);
	const screen = setup();
	expect(fireEvent.click(screen.getByRole("link", { name: url }))).toBe(false);
	fireEvent.click(screen.getByRole("button", { name: "1 source" }));
	expect(fireEvent.click(screen.getByText("Source"))).toBe(false);
	await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
	expect(invoke).toHaveBeenCalledWith("open_external_preview_in_browser", { url });
	expect(preview).not.toHaveBeenCalled();
});

test("web opens external links separately and respects internal and already-handled clicks", () => {
	const open = vi.spyOn(window, "open").mockReturnValue(null);
	const screen = setup();
	expect(fireEvent.click(screen.getByText("Internal"))).toBe(true);
	expect(fireEvent.click(screen.getByText("Credentials"))).toBe(false);
	expect(fireEvent.click(screen.getByText("Handled"))).toBe(false);
	expect(fireEvent.click(screen.getByRole("link", { name: url }))).toBe(false);
	expect(open).toHaveBeenCalledExactlyOnceWith(url, "_blank", "noopener,noreferrer");
});
