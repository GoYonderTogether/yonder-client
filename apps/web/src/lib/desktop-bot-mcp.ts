import type { ApiClient, Endpoints } from "@yonder/api-client";
import { useSessionStore } from "@yonder/ui-data";
import { isContactWindow } from "./contact-window.ts";
import { type BotMcpCapabilitiesTool, createBotMcpCapabilities } from "./desktop-bot-mcp-capabilities.ts";
import { type BotMcpTool, createBotMcpChat, createBotMcpRateLimit } from "./desktop-bot-mcp-chat.ts";
import { type BotMcpModelsTool, createBotMcpModels } from "./desktop-bot-mcp-models.ts";
import { type BotMcpTasksTool, createBotMcpTasks } from "./desktop-bot-mcp-tasks.ts";
import { type DiagnosticsTool, runDiagnosticsTool } from "./device-diagnostics-api.ts";
import { isDesktopExperience, isDesktopShell } from "./platform.ts";

type Tool = BotMcpTool | BotMcpModelsTool | BotMcpTasksTool | BotMcpCapabilitiesTool | DiagnosticsTool;
type Call = { requestId: number; tool: Tool };
type Running = { controller: AbortController; started: Promise<string> };

let running: Running | undefined;
let stopping: Promise<void> | undefined;
const rateLimit = createBotMcpRateLimit();
const isSignedIn = () => useSessionStore.getState().status === "signed-in";

/** Fired when the listener starts or stops, so a settings page showing it updates without a focus. */
export const BOT_MCP_CHANGED = "yonder:desktop-bot-mcp-changed";
const announce = () => window.dispatchEvent(new Event(BOT_MCP_CHANGED));

export function desktopBotMcpSupported() {
	return isDesktopShell() && isDesktopExperience() && !isContactWindow();
}

export async function startDesktopBotMcp(api: Endpoints, client: ApiClient, personId: string): Promise<string> {
	const { Channel, invoke } = await import("@tauri-apps/api/core");
	await stopping;
	if (running || !isSignedIn()) throw new Error("local MCP cannot start");
	// The native side remembers a start for this account, so a restart resumes it here only.
	await invoke("desktop_bot_mcp_set_account", { account: personId });
	const controller = new AbortController();
	const chat = createBotMcpChat({
		api,
		client,
		personId,
		signal: controller.signal,
		isSignedIn,
		rateLimit,
		beginSend: (requestId) => invoke("desktop_bot_mcp_begin_send", { requestId }),
	});
	const toolSession = { api, personId, signal: controller.signal, isSignedIn };
	const models = createBotMcpModels(toolSession);
	const tasks = createBotMcpTasks(toolSession);
	const capabilities = createBotMcpCapabilities(toolSession);
	const channel = new Channel<Call>(({ requestId, tool }) => {
		const action =
			tool.name === "diagnostics_access" ||
			tool.name === "device_diagnostics" ||
			tool.name === "device_connector_calendar_probe"
				? runDiagnosticsTool(api, client, tool, controller.signal)
				: tool.name === "list_models" || tool.name === "update_model_notes"
					? models(tool)
					: tool.name === "dispatch_subtask" ||
							tool.name === "list_tasks" ||
							tool.name === "get_task" ||
							tool.name === "manage_task"
						? tasks(tool)
						: tool.name === "list_capabilities"
							? capabilities()
							: chat(requestId, tool);
		void action.then((outcome) => {
			if (!controller.signal.aborted) return invoke("desktop_bot_mcp_finish", { requestId, outcome }).catch(() => {});
		});
	});
	const session = { controller, started: invoke<string>("desktop_bot_mcp_start", { channel }) };
	running = session;
	try {
		const url = await session.started;
		controller.signal.throwIfAborted();
		announce();
		return url;
	} catch (error) {
		if (!stopping && running === session) running = undefined;
		throw error;
	}
}

export async function desktopBotMcpStatus() {
	const { invoke } = await import("@tauri-apps/api/core");
	await stopping;
	return invoke<string | null>("desktop_bot_mcp_status");
}

/**
 * Resumes local MCP at start-up when the signed-in account left it on here. It runs from the frame,
 * once the account and its data are ready, so a restart keeps the listener rather than turning it
 * off. The native side decides per installation and account; this only asks and starts.
 */
export async function resumeDesktopBotMcp(api: Endpoints, client: ApiClient, personId: string): Promise<void> {
	if (!desktopBotMcpSupported() || running) return;
	if (await desktopBotMcpStatus().catch(() => null)) return;
	const { invoke } = await import("@tauri-apps/api/core");
	await invoke("desktop_bot_mcp_set_account", { account: personId });
	if (!(await invoke<boolean>("desktop_bot_mcp_wants_start").catch(() => false))) return;
	await startDesktopBotMcp(api, client, personId).catch(() => undefined);
}

export async function copyDesktopBotMcpConfig() {
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke<void>("desktop_bot_mcp_copy");
}

export function stopDesktopBotMcp(): Promise<void> {
	if (!desktopBotMcpSupported()) return Promise.resolve();
	if (stopping) return stopping;
	const session = running;
	session?.controller.abort();
	stopping = (async () => {
		// A logout can arrive while the listener is being bound. Stop that listener after it exists.
		await session?.started.catch(() => {});
		const { invoke } = await import("@tauri-apps/api/core");
		await invoke("desktop_bot_mcp_stop");
	})().finally(() => {
		running = undefined;
		stopping = undefined;
		announce();
	});
	return stopping;
}

/** Turning MCP off on purpose also forgets it, so a later launch does not resume it. */
export function forgetDesktopBotMcp(): Promise<void> {
	if (!desktopBotMcpSupported()) return Promise.resolve();
	const session = running;
	session?.controller.abort();
	running = undefined;
	return (async () => {
		await session?.started.catch(() => {});
		const { invoke } = await import("@tauri-apps/api/core");
		await invoke("desktop_bot_mcp_forget");
	})()
		.catch(() => undefined)
		.finally(announce);
}
