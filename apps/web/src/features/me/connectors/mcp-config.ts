// Parse only the documented remote transport. Never guess credentials or execute a command.
const official = {
	"https://mcp.mcd.cn/": "mcdonalds",
	"https://gwmcp.lkcoffee.com/order/user/mcp": "luckin",
} as const;

export interface McpEndpoint {
	name: string;
	url: string;
	host: string;
	provider?: "mcdonalds" | "luckin" | undefined;
	token?: string;
}
export type McpConfig = { kind: "remote"; endpoints: McpEndpoint[] } | { kind: "invalid" | "device" };
function object(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}
export function looksLikeMcp(text: string) {
	return (
		/["']?(?:mcpServers|servers)["']?\s*:\s*[[{]/i.test(text) ||
		(/["'](?:url|serverUrl)["']\s*:/i.test(text) &&
			/["'](?:headers|server|type|token)["']\s*:|\/mcp\b|mcp\.mcd\.cn/i.test(text)) ||
		(/["']command["']\s*:/i.test(text) && /["'](?:args|env)["']\s*:/i.test(text))
	);
}
export function parseMcp(raw: string): McpConfig {
	const invalid = { kind: "invalid" } as const;
	if (raw.length > 65536) return invalid;
	try {
		const trimmed = raw.trim();
		const json = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)?.[1] ?? trimmed;
		const source: unknown = JSON.parse(json);
		if (!object(source)) return invalid;
		const servers = source.mcpServers ?? source.servers ?? { "": source.server ?? source };
		if (!object(servers)) return invalid;
		const entries = Object.entries(servers);
		if (!entries.length || entries.length > 32) return invalid;
		const endpoints: McpEndpoint[] = [];
		for (const [label, server] of entries) {
			if (!object(server)) return invalid;
			if ("command" in server || "args" in server || "env" in server || server.type === "stdio")
				return { kind: "device" };
			if (
				typeof server.url !== "string" ||
				server.url.length > 2048 ||
				!/^https:\/\/[^/@]+(?:\/|$)/i.test(server.url) ||
				/[\\?#\s\p{Cc}]/u.test(server.url)
			)
				return invalid;
			const url = new URL(server.url);
			if (
				url.protocol !== "https:" ||
				url.port ||
				url.password ||
				url.username ||
				!url.hostname.includes(".") ||
				/(?:^|\.)(?:localhost|local|internal|lan|home|arpa|onion|invalid|test)$/.test(url.hostname) ||
				url.hostname.startsWith("[") ||
				/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)
			)
				return invalid;
			const provider = Object.hasOwn(official, url.href) ? official[url.href as keyof typeof official] : undefined;
			if (!provider && (url.hostname === "mcp.mcd.cn" || url.hostname === "gwmcp.lkcoffee.com")) return invalid;
			const headers = server.headers ?? {};
			if (
				!object(headers) ||
				Object.keys(headers).length > 1 ||
				Object.keys(headers).some((key) => key.toLowerCase() !== "authorization")
			)
				return invalid;
			const auth = Object.values(headers)[0];
			const token =
				typeof auth === "string" ? /^Bearer\s+([a-zA-Z0-9._~+/=-]{1,8192})$/i.exec(auth.trim())?.[1] : undefined;
			if ((auth !== undefined || provider) && (!token || !/^[-a-zA-Z0-9._~+/]+=*$/.test(token))) return invalid;
			if ("token" in server || "authorization" in server) return invalid;
			const name = label.trim() || url.hostname;
			if (
				name.length > 64 ||
				name.includes("/") ||
				/Bearer\s+/i.test(name) ||
				/[\p{Cc}\p{Cf}]/u.test(name) ||
				(token && name.includes(token))
			)
				return invalid;
			endpoints.push({ name, url: url.href, host: url.hostname, provider, ...(token ? { token } : {}) });
		}
		return { kind: "remote", endpoints };
	} catch {
		return invalid;
	}
}
