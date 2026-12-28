// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Composer } from "../../../app/composer.tsx";
import { McpApproval } from "./mcp-chat.tsx";
import { looksLikeMcp, parseMcp } from "./mcp-config.ts";

const state = vi.hoisted(() => ({
	unavailable: false,
	importConfig: vi.fn(),
	decide: vi.fn(),
	refetch: vi.fn(),
	items: [] as unknown[],
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<object>()),
	useExternalConnectors: () => ({
		query: { data: { items: [{ id: "mcdonalds", connected: true }] } },
		importConfig: state.importConfig,
		unavailable: state.unavailable,
	}),
	useExternalApprovals: () => ({
		query: { data: { items: state.items }, refetch: state.refetch },
		decide: state.decide,
	}),
}));
vi.mock("@yonder/ui-shell", async (original) => ({
	...(await original<object>()),
	useShellChrome: () => ({ mode: "wide" }),
}));
vi.mock("../../../app/voice-control.tsx", () => ({ VoiceControl: () => null }));
vi.mock("../../../app/use-voice-input.ts", () => ({
	useVoiceInput: () => ({ isListening: false, error: "", cancel: vi.fn() }),
}));

const token = "synthetic-testing-only";
const endpoint = { url: "https://mcp.mcd.cn", headers: { Authorization: `Bearer ${token}` } };
const config = JSON.stringify({ mcpServers: { name: endpoint } });
const action = {
	id: "action",
	conversationId: "owner",
	providerId: "mcdonalds",
	providerName: "Test Kitchen",
	toolName: "submit",
	host: "mcp.mcd.cn",
	description: "Creates a real order.",
	arguments: { quantity: 2, token },
	expiresAt: new Date(Date.now() + 300000).toISOString(),
};
beforeEach(() => {
	vi.stubEnv("VITE_YONDER_ENVIRONMENT", "production");
	state.unavailable = false;
	state.items = [action];
	state.importConfig.mockReset();
	state.decide.mockReset();
});
afterEach(() => vi.unstubAllEnvs());
function composer(draft = "") {
	const onDraftChange = vi.fn(),
		onFiles = vi.fn(),
		onSend = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<Composer
				draft={draft}
				recipientName="Owner"
				disconnected={false}
				disabled={false}
				onDraftChange={onDraftChange}
				onFiles={onFiles}
				onSend={onSend}
				sendOnEnter
			/>
		</I18nextProvider>,
	);
	return { input: screen.getByRole("textbox"), onDraftChange, onFiles, onSend };
}
function approval() {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<McpApproval conversationId="owner" />
		</I18nextProvider>,
	);
}
test.each([
	config,
	JSON.stringify({ servers: { kitchen: endpoint } }),
	JSON.stringify({ server: endpoint }),
	"```json\n" + config + "\n```",
])("recognizes an official endpoint from a complete configuration", (raw) => {
	expect(looksLikeMcp(raw)).toBe(true);
	expect(parseMcp(raw)).toMatchObject({
		kind: "remote",
		endpoints: [{ provider: "mcdonalds", token, url: "https://mcp.mcd.cn/" }],
	});
});
test.each([
	"http://example.org/mcp",
	"https://localhost/mcp",
	"https://127.0.0.1/",
	"https://Kitchen:abc@host.example.org",
	"https://example.org/mcp?q=key",
	"https://mcp.mcd.cn/different",
])("refuses untrusted or alternate endpoint %s", (url) => {
	expect(parseMcp(JSON.stringify({ url }))).toEqual({ kind: "invalid" });
});
test("a long paste cannot enter the draft or file queue; replacing an official connection requires a separate click", async () => {
	const c = composer("my draft");
	state.importConfig.mockResolvedValue({ name: "Kitchen", connected: true, id: "mcdonalds", toolCount: 6 });
	const accepted = fireEvent.paste(c.input, { clipboardData: { files: [], getData: () => config + " ".repeat(700) } });
	expect(accepted).toBe(false);
	expect(c.input).toHaveValue("my draft");
	expect(document.body.innerHTML).not.toContain(token);
	expect(c.onDraftChange).not.toHaveBeenCalled();
	expect(c.onFiles).not.toHaveBeenCalled();
	expect(c.onSend).not.toHaveBeenCalled();
	expect(state.importConfig).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Replace and connect" }));
	expect(state.importConfig).toHaveBeenCalledWith({ url: "https://mcp.mcd.cn/", token });
	expect(await screen.findByText("Tools (6)")).toBeVisible();
});
test("mobile non-paste input and pre-existing drafts cannot bypass the guard", () => {
	const c = composer();
	fireEvent.change(c.input, { target: { value: config } });
	expect(c.onDraftChange).not.toHaveBeenCalled();
	expect(c.input).toHaveValue("");
	expect(state.importConfig).not.toHaveBeenCalled();
});
test("the final send path blocks previously loaded configurations", () => {
	const c = composer(config);
	fireEvent.keyDown(c.input, { key: "Enter" });
	expect(c.onSend).not.toHaveBeenCalled();
	expect(c.onDraftChange).toHaveBeenCalledWith("");
});
test("device configuration does not echo arguments or call the service", () => {
	const c = composer();
	const json = JSON.stringify({ mcpServers: { desktop: { command: "node", args: [token] } } });
	fireEvent.paste(c.input, { clipboardData: { files: [], getData: () => json } });
	expect(screen.getByText(/needs a computer/)).toBeVisible();
	expect(document.body.innerHTML).not.toContain(token);
	expect(state.importConfig).not.toHaveBeenCalled();
	expect(c.onDraftChange).not.toHaveBeenCalled();
});
test("no expired or other-conversation approval is shown", () => {
	state.items = [
		{ ...action, conversationId: "another" },
		{ ...action, expiresAt: "2000-01-01T00:00:00Z" },
	];
	approval();
	expect(screen.queryByText("Review")).toBeNull();
});
test.each([
	["Allow once", "approve", "completed", "Action completed"],
	["Reject", "reject", "rejected", "Action declined"],
] as const)("a decision via %s is sent exactly once", async (label, choice, status, result) => {
	state.decide.mockResolvedValue({ ok: true, status });
	approval();
	fireEvent.click(screen.getByText("Review"));
	expect(screen.getByText("Creates a real order.")).toBeVisible();
	expect(screen.getByText("2")).toBeVisible();
	expect(document.body.innerHTML).not.toContain(token);
	expect(state.decide).not.toHaveBeenCalled();
	const button = screen.getByRole("button", { name: label });
	fireEvent.click(button);
	fireEvent.click(button);
	expect(state.decide).toHaveBeenCalledOnce();
	expect(state.decide).toHaveBeenCalledWith("action", choice);
	await waitFor(() => expect(screen.getByText(result)).toBeVisible());
});
test("an ambiguous network outcome has no retry action", async () => {
	state.decide.mockRejectedValue(Error(token));
	approval();
	fireEvent.click(screen.getByText("Review"));
	fireEvent.click(screen.getByRole("button", { name: "Allow once" }));
	expect(await screen.findByText(/Outcome unknown/)).toBeVisible();
	expect(screen.queryByRole("button", { name: "Allow once" })).toBeNull();
	expect(document.body.innerHTML).not.toContain(token);
	expect(state.decide).toHaveBeenCalledOnce();
});

test("an older service keeps the configuration out of chat and cannot request import", () => {
	state.unavailable = true;
	const c = composer("my draft");
	expect(fireEvent.paste(c.input, { clipboardData: { files: [], getData: () => config } })).toBe(false);
	expect(screen.getByRole("alert")).toHaveTextContent("does not support MCP import");
	expect(c.input).toHaveValue("my draft");
	expect(document.body.innerHTML).not.toContain(token);
	expect(c.onDraftChange).not.toHaveBeenCalled();
	expect(c.onFiles).not.toHaveBeenCalled();
	expect(c.onSend).not.toHaveBeenCalled();
	expect(state.importConfig).not.toHaveBeenCalled();
});
