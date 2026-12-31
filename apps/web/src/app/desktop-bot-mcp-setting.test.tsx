// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DesktopBotMcpSetting } from "./desktop-bot-mcp-setting.tsx";

const mcp = vi.hoisted(() => ({
	supported: true,
	status: null as string | null,
	start: vi.fn(async () => "http://127.0.0.1:45973/mcp"),
	forget: vi.fn(async () => undefined),
	copy: vi.fn(async () => undefined),
}));

// A stable data slice, as the real provider keeps it: a new object per render would restart the effect.
const data = { api: {}, client: {} };
vi.mock("@yonder/ui-data", () => ({
	useData: () => data,
	usePerson: () => ({ id: "member" }),
}));
vi.mock("../lib/desktop-bot-mcp.ts", () => ({
	BOT_MCP_CHANGED: "yonder:desktop-bot-mcp-changed",
	desktopBotMcpSupported: () => mcp.supported,
	desktopBotMcpStatus: async () => mcp.status,
	startDesktopBotMcp: mcp.start,
	forgetDesktopBotMcp: mcp.forget,
	copyDesktopBotMcpConfig: mcp.copy,
}));

beforeEach(() => {
	vi.clearAllMocks();
	mcp.supported = true;
	mcp.status = null;
	mcp.start.mockImplementation(async () => "http://127.0.0.1:45973/mcp");
});

afterEach(() => cleanup());

function show() {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<DesktopBotMcpSetting />
		</I18nextProvider>,
	);
}

test("the page shows what the frame already resumed", async () => {
	mcp.status = "http://127.0.0.1:45973/mcp";
	show();
	const toggle = await screen.findByRole("switch", { name: /^Local assistant MCP/ });
	await waitFor(() => expect(toggle).toBeChecked());
	// Showing the state never starts a second listener.
	expect(mcp.start).not.toHaveBeenCalled();
});

test("turning it off forgets the choice so a restart stays off", async () => {
	mcp.status = "http://127.0.0.1:45973/mcp";
	show();
	const toggle = await screen.findByRole("switch", { name: /^Local assistant MCP/ });
	await waitFor(() => expect(toggle).toBeChecked());
	await act(async () => fireEvent.click(toggle));
	expect(mcp.forget).toHaveBeenCalledTimes(1);
	await waitFor(() => expect(toggle).not.toBeChecked());
});

test("turning it on starts the listener and offers the configuration to copy", async () => {
	show();
	const toggle = await screen.findByRole("switch", { name: /^Local assistant MCP/ });
	await waitFor(() => expect(toggle).not.toBeChecked());
	await act(async () => fireEvent.click(toggle));
	expect(mcp.start).toHaveBeenCalledWith(data.api, data.client, "member");
	const copy = await screen.findByRole("button", { name: /Copy MCP configuration/ });
	await act(async () => fireEvent.click(copy));
	expect(mcp.copy).toHaveBeenCalledTimes(1);
});
