// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import type { TrayRecording, TraySnapshot } from "../../lib/tray-bridge.ts";
import { TrayPanel, TrayPanelView } from "./panel.tsx";

const bridge = vi.hoisted(() => ({ observe: vi.fn() }));
vi.mock("../../lib/tray-bridge.ts", () => ({ observeTrayActivity: bridge.observe, sendTrayAction: vi.fn() }));

function panel(props: Parameters<typeof TrayPanelView>[0]) {
	return (
		<I18nextProvider i18n={createI18n("en")}>
			<TrayPanelView {...props} />
		</I18nextProvider>
	);
}

test("the header has no icons, no divider lines, and the footer offers only the main window and quit", () => {
	const onAction = vi.fn();
	const { container } = render(panel({ activity: [], onAction }));
	expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Yonder");
	expect(screen.queryByRole("button", { name: "Settings" })).not.toBeInTheDocument();
	expect(screen.queryByRole("button", { name: "Check for updates" })).not.toBeInTheDocument();
	expect(container.querySelector("[class*='border']")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Open main window" }));
	fireEvent.click(screen.getByRole("button", { name: "Quit Yonder" }));
	expect(screen.getByRole("alertdialog")).toHaveTextContent("Quitting may interrupt");
	expect(onAction).not.toHaveBeenCalledWith("quit");
	fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
	expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Quit Yonder" }));
	fireEvent.click(screen.getByRole("button", { name: "Quit Yonder" }));
	expect(onAction.mock.calls).toEqual([["open-main"], ["quit"]]);
});

test("the tray distinguishes empty from local work whose conversation is unknown", () => {
	const onAction = vi.fn();
	const { rerender } = render(panel({ activity: [], onAction }));
	expect(screen.getByText("No active tasks on this device")).toBeInTheDocument();
	rerender(panel({ activity: [], onAction, unattributed: true }));
	expect(screen.queryByText("No active tasks on this device")).not.toBeInTheDocument();
	expect(screen.getByText("Local task running · Assistant and chat unavailable")).toBeInTheDocument();
});

test("a local task is one row with the Bot avatar, its chat title and what it is doing", () => {
	const activity = [
		{
			botId: "bot-a",
			botName: "Bot A",
			botAvatarUrl: "https://example.test/a.png",
			entries: [{ id: "chat-a", conversationTitle: "A work session with a very long title", activity: "Reading" }],
		},
		{
			botId: "bot-b",
			botName: "Bot B",
			entries: [{ id: "chat-b", conversationTitle: "Weekly recap", activity: "Writing" }],
		},
	];
	const { rerender } = render(panel({ activity, onAction: vi.fn() }));
	const rows = screen.getAllByRole("listitem");
	expect(rows).toHaveLength(2);
	const [row] = rows;
	if (!row) throw new Error("expected a task row");
	expect(within(row).getByTitle("A work session with a very long title")).toHaveClass("truncate");
	expect(within(row).getByTitle("Reading")).toHaveClass("truncate");
	expect(row.querySelector("[data-avatar-fallback]")).not.toBeNull();
	// The Bot's name is not a heading any more; the avatar carries the attribution.
	expect(screen.queryByRole("heading", { level: 3 })).not.toBeInTheDocument();
	rerender(
		panel({
			activity: [
				{
					botId: "bot-a",
					botName: "Bot A",
					botAvatarUrl: "https://example.test/a.png",
					entries: [
						{
							id: "chat-a",
							conversationTitle: "A work session with a very long title",
							activity: "Searching local files",
						},
					],
				},
			],
			onAction: vi.fn(),
		}),
	);
	expect(within(screen.getByRole("listitem")).getByTitle("Searching local files")).toHaveClass("truncate");
});

test("no recording the panel offers start, and the buttons send their actions", () => {
	const onAction = vi.fn();
	render(panel({ activity: [], onAction, recording: { active: false, paused: false, elapsedMs: 0, canStart: true } }));
	expect(screen.getByText("Recording notes")).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
	expect(onAction).toHaveBeenCalledWith("recording-start");
});

test("start is disabled when the recorder cannot start, and a null recording draws no card", () => {
	const { rerender } = render(
		panel({
			activity: [],
			onAction: vi.fn(),
			recording: { active: false, paused: false, elapsedMs: 0, canStart: false },
		}),
	);
	expect(screen.getByRole("button", { name: "Start recording" })).toBeDisabled();
	rerender(panel({ activity: [], onAction: vi.fn(), recording: null }));
	expect(screen.queryByText("Recording notes")).not.toBeInTheDocument();
	expect(screen.queryByRole("button", { name: "Start recording" })).not.toBeInTheDocument();
});

test("an active recording shows the red dot, duration and pause/end actions", () => {
	const onAction = vi.fn();
	const recording: TrayRecording = { active: true, paused: false, elapsedMs: 63_000, canPause: true };
	render(panel({ activity: [], onAction, recording }));
	expect(screen.getByText("00:01:03")).toBeInTheDocument();
	expect(screen.getByText("Recording")).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Pause recording" }));
	expect(onAction).toHaveBeenCalledWith("recording-pause");
});

test("a paused recording shows the grey dot, the same duration and resume", () => {
	const onAction = vi.fn();
	render(
		panel({ activity: [], onAction, recording: { active: true, paused: true, elapsedMs: 5_000, canPause: true } }),
	);
	expect(screen.getByText("00:00:05")).toBeInTheDocument();
	expect(screen.getByText("Recording paused")).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Resume recording" }));
	expect(onAction).toHaveBeenCalledWith("recording-resume");
});

test("pause is disabled when the recorder cannot pause", () => {
	render(
		panel({
			activity: [],
			onAction: vi.fn(),
			recording: { active: true, paused: false, elapsedMs: 0, canPause: false },
		}),
	);
	expect(screen.getByRole("button", { name: "Pause recording" })).toBeDisabled();
});

test("ending a recording confirms first and only then sends recording-stop", () => {
	const onAction = vi.fn();
	render(
		panel({ activity: [], onAction, recording: { active: true, paused: false, elapsedMs: 30_000, canPause: true } }),
	);
	fireEvent.click(screen.getByRole("button", { name: "End recording" }));
	const dialog = screen.getByRole("alertdialog");
	expect(dialog).toHaveTextContent("End this recording?");
	expect(dialog).toHaveTextContent("00:00:30");
	expect(onAction).not.toHaveBeenCalled();
	fireEvent.click(within(dialog).getByRole("button", { name: "Continue recording" }));
	expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
	expect(onAction).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "End recording" }));
	// The confirmation view replaces the card, so the only «End recording» now is its confirm button.
	fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "End recording" }));
	expect(onAction.mock.calls).toEqual([["recording-stop"]]);
});

test("a successful snapshot clears a previous native read failure", async () => {
	let recover!: (snapshot: TraySnapshot) => void;
	let fail!: () => void;
	bridge.observe.mockImplementation(async (next: typeof recover, rejected: typeof fail) => {
		recover = next;
		fail = rejected;
		fail();
		return () => {};
	});
	render(<TrayPanel />);
	expect(await screen.findByText("Task status unavailable")).toBeInTheDocument();
	act(() => recover({ groups: [], unattributed: false }));
	expect(screen.getByText("No active tasks on this device")).toBeInTheDocument();
	act(() => fail());
	act(() =>
		recover({
			groups: [
				{
					botId: "bot-a",
					botName: "Bot A",
					entries: [{ id: "chat-a", conversationTitle: "Review", activity: "Reading" }],
				},
			],
			unattributed: false,
		}),
	);
	expect(screen.getByText("Review")).toBeInTheDocument();
	act(() => recover({ groups: [], unattributed: false }));
	expect(screen.getByText("No active tasks on this device")).toBeInTheDocument();
	expect(screen.queryByText("Task status unavailable")).not.toBeInTheDocument();
});

test("right click exposes only update and quit, with Escape, blur and quit confirmation", () => {
	const onAction = vi.fn();
	render(panel({ compact: true, activity: [], recording: { active: true, paused: false, elapsedMs: 1000 }, onAction }));
	expect(screen.getAllByRole("button")).toHaveLength(2);
	fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
	expect(onAction.mock.calls).toEqual([["check-updates"]]);
	const quit = () => fireEvent.click(screen.getByRole("button", { name: "Quit" }));
	quit();
	expect(screen.getByRole("alertdialog")).toHaveTextContent("Quitting may interrupt");
	expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
	fireEvent.keyDown(window, { key: "Escape" });
	expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
	quit();
	fireEvent.blur(window);
	expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
	fireEvent.keyDown(window, { key: "Escape" });
	expect(onAction.mock.calls).toEqual([["check-updates"], ["dismiss"]]);
	quit();
	quit();
	expect(onAction.mock.calls.at(-1)).toEqual(["quit"]);
});

test("switching the shared tray window between mouse buttons clears either confirmation", async () => {
	const media = Object.assign(new EventTarget(), { matches: false });
	vi.stubGlobal("matchMedia", () => media);
	bridge.observe.mockImplementation(async (next: (snapshot: TraySnapshot) => void) => {
		next({ groups: [], unattributed: false, recording: { active: true, elapsedMs: 0, paused: false } });
		return () => {};
	});
	try {
		render(<TrayPanel />);
		fireEvent.click(await screen.findByRole("button", { name: "End recording" }));
		expect(screen.getByRole("alertdialog")).toBeInTheDocument();
		media.matches = true;
		act(() => {
			media.dispatchEvent(new Event("change"));
		});
		expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Quit" }));
		expect(screen.getByRole("alertdialog")).toBeInTheDocument();
		media.matches = false;
		act(() => {
			media.dispatchEvent(new Event("change"));
		});
		expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: "End recording" })).toBeInTheDocument();
	} finally {
		vi.unstubAllGlobals();
	}
});
