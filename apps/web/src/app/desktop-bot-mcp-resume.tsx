import { useData } from "@yonder/ui-data";
import { useEffect } from "react";
import { resumeDesktopBotMcp } from "../lib/desktop-bot-mcp.ts";

/**
 * Keeps local MCP running across restarts for the account that left it on for this installation.
 * It is mounted by the frame once the account is known; the native side decides per installation
 * and account, and the settings page only shows what is running.
 */
export function DesktopBotMcpResume({ personId }: { personId: string | undefined }) {
	const { api, client } = useData();
	useEffect(() => {
		if (personId) void resumeDesktopBotMcp(api, client, personId);
	}, [api, client, personId]);
	return null;
}
