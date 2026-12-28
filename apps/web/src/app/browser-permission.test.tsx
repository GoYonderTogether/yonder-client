// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { BrowserPermission } from "./browser-permission.tsx";

const { invoke, listen } = vi.hoisted(() => ({
	invoke: vi.fn(),
	listen: vi.fn(async (_name: string, _receive: (event: unknown) => void) => () => {}),
}));
vi.mock("../lib/local-files.ts", () => ({ invokeLocalFiles: invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
afterEach(() => {
	cleanup();
	invoke.mockReset();
	listen.mockClear();
});
function show() {
	return render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<BrowserPermission />
		</I18nextProvider>,
	);
}
const pending = {
	id: "session_a",
	engine: "edge",
	pendingOrigin: "https://example.org:8080",
	url: "https://example.org:8080/secret",
};
test.each([true, false])(
	"only sends the explicitly chosen decision for the exact origin and session: %s",
	async (approved) => {
		invoke.mockResolvedValueOnce({ sessions: [pending] });
		show();
		await screen.findByText(pending.pendingOrigin);
		expect(screen.queryByText(/secret/)).toBeNull();
		expect(invoke.mock.calls).toEqual([["task_browser_state"]]);
		fireEvent.click(screen.getByRole("button", { name: approved ? "本次允许" : "拒绝" }));
		expect(invoke).toHaveBeenLastCalledWith("task_browser_approve_origin", {
			sessionId: pending.id,
			origin: pending.pendingOrigin,
			approved,
		});
	},
);
test("a newer session event supersedes a stale snapshot and Stop targets only the chosen session", async () => {
	let finish!: (value: unknown) => void;
	invoke.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			}),
	);
	show();
	await waitFor(() => expect(invoke).toHaveBeenCalled());
	const receive = listen.mock.calls[0]?.[1] as unknown as (event: unknown) => void;
	await act(async () => {
		receive({
			payload: {
				sessions: [
					{ id: "session_b", engine: "chrome" },
					{ id: "builtin", engine: "builtin" },
				],
			},
		});
		finish({ sessions: [pending] });
	});
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(screen.getAllByRole("button")).toHaveLength(1);
	fireEvent.click(screen.getByRole("button", { name: "停止控制 Chrome" }));
	expect(invoke).toHaveBeenLastCalledWith("task_browser_stop", { sessionId: "session_b" });
});
