import type { ApiClient, Endpoints } from "@yonder/api-client";
import { useSessionStore } from "@yonder/ui-data";
import { isContactWindow } from "./contact-window.ts";
import { type BotMcpTool, createBotMcpChat, createBotMcpRateLimit } from "./desktop-bot-mcp-chat.ts";
import { isDesktopExperience, isDesktopShell } from "./platform.ts";

type Call = { requestId: number; tool: BotMcpTool };
type Running = { controller: AbortController; started: Promise<string> };

let running: Running | undefined;
let stopping: Promise<void> | undefined;
const rateLimit = createBotMcpRateLimit();
const isSignedIn = () => useSessionStore.getState().status === "signed-in";

export function desktopBotMcpSupported() {
	return isDesktopShell() && isDesktopExperience() && !isContactWindow();
}

export async function startDesktopBotMcp(api: Endpoints, client: ApiClient, personId: string): Promise<string> {
	const { Channel, invoke } = await import("@tauri-apps/api/core");
	await stopping;
	if (running || !isSignedIn()) throw new Error("local MCP cannot start");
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
	const channel = new Channel<Call>(({ requestId, tool }) => {
		void chat(requestId, tool).then((outcome) => {
			if (!controller.signal.aborted) return invoke("desktop_bot_mcp_finish", { requestId, outcome }).catch(() => {});
		});
	});
	const session = { controller, started: invoke<string>("desktop_bot_mcp_start", { channel }) };
	running = session;
	try {
		const url = await session.started;
		controller.signal.throwIfAborted();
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
	});
	return stopping;
}
