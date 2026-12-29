// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { AppNoticeProvider, useAppNotice, useDismissAppNotice, useScopedNotice } from "../features/shared/notice.tsx";
import { useReconnectNotice } from "./app-notice.tsx";

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function Controls({ undo }: { undo?: () => void }) {
	const notify = useAppNotice();
	const dismiss = useDismissAppNotice();
	return (
		<>
			<button type="button" onClick={() => notify({ key: "a", text: "Interruption", tone: "error" })}>
				Show error
			</button>
			<button type="button" onClick={() => notify({ key: "b", text: "Minor message" })}>
				Show info
			</button>
			{undo && (
				<button
					type="button"
					onClick={() => notify({ key: "c", text: "Archived", action: { label: "Undo", run: undo } })}
				>
					Archive
				</button>
			)}
			<button type="button" onClick={() => dismiss("b")}>
				Dismiss info
			</button>
		</>
	);
}

function Chat({ disconnected, active, page }: { disconnected: boolean; active: boolean; page?: boolean }) {
	useReconnectNotice(disconnected, active, "person", page === undefined ? {} : { page });
	return null;
}

test("passive notices preserve focus and each unique queued notice gets a full turn", () => {
	vi.useFakeTimers();
	const tree = (scope: string) => (
		<AppNoticeProvider scope={scope}>
			<Controls />
		</AppNoticeProvider>
	);
	const { rerender } = render(tree("first"));
	const error = screen.getByRole("button", { name: "Show error" });
	error.focus();
	fireEvent.click(error);
	const status = screen.getByRole("status");
	expect(status).toHaveTextContent("Interruption");
	expect(status.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
	expect(error).toHaveFocus();
	act(() => vi.advanceTimersByTime(4000));
	fireEvent.click(error);
	fireEvent.click(screen.getByRole("button", { name: "Show info" }));
	expect(status).not.toHaveTextContent("Minor message");
	act(() => vi.advanceTimersByTime(500));
	expect(status).toHaveTextContent("Minor message");
	expect(status.querySelector("svg")).toBeNull();
	act(() => vi.advanceTimersByTime(1499));
	expect(status).toHaveTextContent("Minor message");
	act(() => vi.advanceTimersByTime(1));
	expect(status).toBeEmptyDOMElement();
	fireEvent.click(error);
	fireEvent.click(screen.getByRole("button", { name: "Show info" }));
	rerender(tree("second"));
	act(() => vi.advanceTimersByTime(9000));
	expect(status).toBeEmptyDOMElement();
});

test("action timers pause for both the keyboard and the pointer without keeping stale queued events", () => {
	vi.useFakeTimers();
	const undo = vi.fn();
	render(
		<AppNoticeProvider>
			<Controls undo={undo} />
		</AppNoticeProvider>,
	);
	const status = screen.getByRole("status");
	fireEvent.click(screen.getByText("Show info"));
	fireEvent.click(screen.getByText("Archive"));
	expect(status).toHaveTextContent("Minor message");
	act(() => vi.advanceTimersByTime(1500));
	const action = screen.getByText("Undo");
	fireEvent.mouseEnter(action);
	fireEvent.click(screen.getByText("Show info"));
	act(() => vi.advanceTimersByTime(15000));
	expect(status).toHaveTextContent("Archived");
	act(() => action.focus());
	fireEvent.mouseLeave(action);
	act(() => vi.advanceTimersByTime(6000));
	expect(action).toHaveFocus();
	act(() => action.blur());
	act(() => vi.advanceTimersByTime(4999));
	expect(status).toHaveTextContent("Archived");
	act(() => vi.advanceTimersByTime(1));
	expect(status).toBeEmptyDOMElement();
	expect(undo).not.toHaveBeenCalled();
});

test("Undo dismisses immediately and leaves the next notice its full duration", () => {
	vi.useFakeTimers();
	const undo = vi.fn();
	render(
		<AppNoticeProvider>
			<Controls undo={undo} />
		</AppNoticeProvider>,
	);
	const status = screen.getByRole("status");
	fireEvent.click(screen.getByText("Archive"));
	fireEvent.click(screen.getByText("Show info"));
	act(() => vi.advanceTimersByTime(4999));
	fireEvent.click(screen.getByText("Undo"));
	expect(undo).toHaveBeenCalledOnce();
	expect(status).toHaveTextContent("Minor message");
	expect(status.querySelector("svg")).toBeNull();
	act(() => vi.advanceTimersByTime(1499));
	expect(status).toHaveTextContent("Minor message");
	act(() => vi.advanceTimersByTime(1));
	expect(status).toBeEmptyDOMElement();
});

test("dismissing a queued notice prevents it from surfacing once it becomes stale", () => {
	vi.useFakeTimers();
	render(
		<AppNoticeProvider scope="person">
			<Controls />
		</AppNoticeProvider>,
	);
	fireEvent.click(screen.getByRole("button", { name: "Show error" }));
	fireEvent.click(screen.getByRole("button", { name: "Show info" }));
	fireEvent.click(screen.getByRole("button", { name: "Dismiss info" }));
	act(() => vi.advanceTimersByTime(4500));
	expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

test("realtime notices skip brief disconnects, hide at recovery, and appear only once per outage", () => {
	vi.useFakeTimers();
	vi.spyOn(document, "hasFocus").mockReturnValue(true);
	vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
	const i18n = createI18n("en");
	const tree = (disconnected: boolean, active = true) => (
		<I18nextProvider i18n={i18n}>
			<AppNoticeProvider scope="person">
				<Chat disconnected={disconnected} active={active} />
			</AppNoticeProvider>
		</I18nextProvider>
	);
	const { rerender } = render(tree(true));
	const notice = screen.getByRole("status");
	act(() => vi.advanceTimersByTime(1500));
	rerender(tree(false));
	act(() => vi.advanceTimersByTime(3000));
	expect(notice).toBeEmptyDOMElement();
	rerender(tree(true, false));
	act(() => vi.advanceTimersByTime(3000));
	expect(notice).toBeEmptyDOMElement();
	rerender(tree(true));
	act(() => vi.advanceTimersByTime(3000));
	expect(notice).toHaveTextContent("Connection lost. Reconnecting.");
	act(() => vi.advanceTimersByTime(4500));
	rerender(tree(true, false));
	rerender(tree(true));
	act(() => vi.advanceTimersByTime(3000));
	expect(notice).toBeEmptyDOMElement();
	rerender(tree(false));
	rerender(tree(true));
	act(() => vi.advanceTimersByTime(3000));
	expect(notice).toHaveTextContent("Connection lost. Reconnecting.");
	rerender(tree(false));
	expect(notice).toBeEmptyDOMElement();
});

test("an outage is reported on any signed-in page, not only inside a conversation", () => {
	vi.useFakeTimers();
	vi.spyOn(document, "hasFocus").mockReturnValue(true);
	vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
	const i18n = createI18n("en");
	const tree = (disconnected: boolean, active: boolean) => (
		<I18nextProvider i18n={i18n}>
			<AppNoticeProvider scope="person">
				<Chat disconnected={disconnected} active={active} page />
			</AppNoticeProvider>
		</I18nextProvider>
	);
	const { rerender } = render(tree(true, false));
	const notice = screen.getByRole("status");
	act(() => vi.advanceTimersByTime(3000));
	expect(notice).toHaveTextContent("Connection lost. Reconnecting.");
	rerender(tree(false, false));
	expect(notice).toBeEmptyDOMElement();
});

test("a scope change drops active and pending notices and invalidates late callbacks even after returning", () => {
	const { result, rerender } = renderHook((scope) => useScopedNotice(scope), {
		initialProps: "a",
		wrapper: ({ children }) => <AppNoticeProvider>{children}</AppNoticeProvider>,
	});
	const old = result.current;
	act(() => {
		result.current.show({ key: "voice", text: "Lost" });
		result.current.show({ key: "attachment", text: "Invalid" });
	});
	expect(screen.getByRole("status")).toHaveTextContent("Lost");
	rerender("b");
	expect(screen.getByRole("status")).toBeEmptyDOMElement();
	rerender("a");
	act(() => {
		old.show({ key: "voice", text: "Stale" });
		result.current.show({ key: "voice", text: "Denied" });
		old.dismiss("voice");
	});
	expect(screen.getByRole("status")).toHaveTextContent("Denied");
	act(() => result.current.show({ key: "voice", text: "Recovered" }));
	expect(screen.getByRole("status")).toHaveTextContent("Recovered");
	act(() => result.current.dismiss("voice"));
	expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

test("duplicate action labels use the latest target without extending the deadline", () => {
	vi.useFakeTimers();
	const first = vi.fn();
	const second = vi.fn();
	const tree = (undo: () => void) => (
		<AppNoticeProvider>
			<Controls undo={undo} />
		</AppNoticeProvider>
	);
	const { rerender } = render(tree(first));
	fireEvent.click(screen.getByText("Archive"));
	act(() => vi.advanceTimersByTime(4000));
	rerender(tree(second));
	fireEvent.click(screen.getByText("Archive"));
	fireEvent.click(screen.getByText("Undo"));
	expect(first).not.toHaveBeenCalled();
	expect(second).toHaveBeenCalledOnce();
	fireEvent.click(screen.getByText("Archive"));
	act(() => vi.advanceTimersByTime(4000));
	rerender(tree(first));
	fireEvent.click(screen.getByText("Archive"));
	act(() => vi.advanceTimersByTime(1000));
	expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

test.each([
	["info", "Copied", 1500, null],
	["success", "Shared", 1500, "check"],
	["warning", "Interrupted", 4500, "triangle-alert"],
	["error", "Failed", 4500, "circle-alert"],
] as const)("%s feedback does not restart on repeat", (tone, text, duration, icon) => {
	vi.useFakeTimers();
	const { result } = renderHook(useAppNotice, {
		wrapper: ({ children }) => <AppNoticeProvider>{children}</AppNoticeProvider>,
	});
	const show = () => result.current({ key: "notice", tone, text });
	act(show);
	const status = screen.getByRole("status");
	expect(status).toHaveAttribute("aria-atomic", "true");
	expect(status).toHaveTextContent(text);
	const svg = status.querySelector("svg");
	if (icon) {
		expect(svg).toHaveClass(`lucide-${icon}`);
		expect(svg).toHaveAttribute("aria-hidden", "true");
	} else expect(svg).toBeNull();
	act(() => vi.advanceTimersByTime(750));
	act(show);
	act(() => vi.advanceTimersByTime(duration - 751));
	expect(status).toHaveTextContent(text);
	act(() => vi.advanceTimersByTime(1));
	expect(status).toBeEmptyDOMElement();
});
