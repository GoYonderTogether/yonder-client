// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { Composer } from "./composer.tsx";
import {
	RecordDockButton,
	RecordDockProvider,
	useRecordDockAction,
	useRegisterRecordComposer,
} from "./record-dock.tsx";

vi.mock("./use-voice-input.ts", () => ({ useVoiceInput: () => ({ isListening: false, error: "", cancel: vi.fn() }) }));

function Root({ open }: { open: (() => void) | undefined }) {
	const docked = useRegisterRecordComposer(open);
	return open && !docked ? (
		<button type="button" onClick={open}>
			Page fallback
		</button>
	) : null;
}

function Chat({ mobile, draft, send }: { mobile: boolean; draft: string; send: () => void }) {
	const open = useRecordDockAction();
	return (
		<Composer
			recipientName="Bot"
			placeholder="Chat with Bot"
			recordAction={open && <RecordDockButton open={open} />}
			draft={draft}
			onDraftChange={vi.fn()}
			onSend={send}
			onSendVoice={vi.fn()}
			onMeeting={vi.fn()}
			disabled={false}
			disconnected={false}
			mobilePicker={mobile}
			sendOnEnter={!mobile}
		/>
	);
}

test.each([true, false])(
	"the root record action preserves the same Bot draft, focus, toolbar and send path (mobile=%s)",
	(mobile) => {
		const open = vi.fn();
		const send = vi.fn();
		const i18n = createI18n("en");
		const scene = (callback?: () => void, draft = "", enabled = true, covered = false) => (
			<I18nextProvider i18n={i18n}>
				<RecordDockProvider enabled={enabled} covered={covered}>
					<Root open={callback} />
					<Chat mobile={mobile} draft={draft} send={send} />
				</RecordDockProvider>
			</I18nextProvider>
		);
		const view = render(scene(open));
		const editor = screen.getByRole("textbox");
		const add = () => screen.queryByRole("button", { name: "New" });
		const attach = () => screen.queryByRole("button", { name: "Attach" });
		expect(screen.getByText("Bot", { selector: "bdi" })).toBeInTheDocument();
		expect(editor).toHaveAttribute("placeholder", "Chat with Bot");
		expect(attach()).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Voice input" })).toBeEnabled();
		expect(screen.queryByText("Page fallback")).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "New" }));
		expect(open.mock.calls).toEqual([[]]);
		expect(send).not.toHaveBeenCalled();
		act(() => editor.focus());
		expect(add()).not.toBeInTheDocument();
		expect(attach()).toBeEnabled();
		fireEvent.click(screen.getByRole("button", { name: "Attach" }));
		expect(screen.getByRole("button", { name: "Recording notes" })).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "Recording notes" }));
		view.rerender(scene(open, "Saved Bot draft"));
		fireEvent.click(screen.getByRole("button", { name: "Send" }));
		expect(send).toHaveBeenCalledOnce();
		expect(open).toHaveBeenCalledOnce();
		act(() => editor.blur());
		const next = vi.fn();
		view.rerender(scene(next, "Saved Bot draft"));
		fireEvent.click(screen.getByRole("button", { name: "New" }));
		expect(next.mock.calls).toEqual([[]]);
		expect(screen.getByRole("textbox")).toBe(editor);
		expect(editor).toHaveValue("Saved Bot draft");
		expect(send).toHaveBeenCalledOnce();
		view.rerender(scene(undefined));
		expect(add()).not.toBeInTheDocument();
		expect(attach()).toBeEnabled();
		expect(screen.getByRole("textbox")).toBe(editor);
		view.rerender(scene(open, "", false));
		expect(add()).not.toBeInTheDocument();
		expect(screen.getByText("Page fallback")).toBeVisible();
		view.rerender(scene(open, "", true, true));
		expect(screen.queryByText("Page fallback")).not.toBeInTheDocument();
		expect(add()).not.toBeInTheDocument();
		expect(attach()).toBeEnabled();
		view.rerender(scene(open));
		expect(add()).toBeEnabled();
		expect(attach()).not.toBeInTheDocument();
	},
);
