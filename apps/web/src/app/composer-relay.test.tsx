// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { Composer } from "./composer.tsx";

vi.mock("./voice-control.tsx", () => ({ VoiceControl: () => null }));
vi.mock("./use-voice-input.ts", () => ({ useVoiceInput: () => ({ isListening: false, error: "", cancel: vi.fn() }) }));

const run = vi.fn();

function renderComposer(withRelay: boolean) {
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<Composer
				recipientName="Bot"
				draft=""
				onDraftChange={vi.fn()}
				onSend={vi.fn()}
				disabled={false}
				disconnected={false}
				sendOnEnter
				{...(withRelay ? { visitRelay: { action: { run, disabled: false }, status: null } } : {})}
			/>
		</I18nextProvider>,
	);
}

test("relay-to-Bot is an item in the + menu, not a row above the composer", () => {
	renderComposer(true);
	expect(screen.queryByRole("button", { name: "Ask the assistant to pass it on" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Attach" }));
	fireEvent.click(screen.getByRole("button", { name: "Ask the assistant to pass it on" }));
	expect(run).toHaveBeenCalledOnce();
});

test("without a visit the + menu has no relay item", () => {
	renderComposer(false);
	fireEvent.click(screen.getByRole("button", { name: "Attach" }));
	expect(screen.queryByRole("button", { name: "Ask the assistant to pass it on" })).toBeNull();
});
