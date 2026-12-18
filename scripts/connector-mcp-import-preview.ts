/**
 * Local-only draft parsing. A parsed URL is not authorization to fetch it.
 * DNS, redirects, OAuth, and handshake belong to the eventual connection action.
 */
type ErrorCode = "empty" | "too_large" | "invalid_json" | "one_server_required" | "unsupported_fields" | "invalid_url";
type Preview = { ok: true; name: string; host: string; url: string } | { ok: false; error: ErrorCode };
type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue =>
	Boolean(value) && typeof value === "object" && !Array.isArray(value);

export function previewMcpImport(raw: string, mode: "link" | "json"): Preview {
	const error = (reason: ErrorCode): Preview => ({ ok: false, error: reason });
	const input = raw.trim();
	if (!input) return error("empty");
	if (input.length > 12_000) return error("too_large");
	let address: unknown = input;
	let name: unknown;
	if (mode === "json") {
		let parsed: unknown;
		try {
			parsed = JSON.parse(input);
		} catch {
			return error("invalid_json");
		}
		if (!record(parsed)) return error("invalid_json");
		if ("mcpServers" in parsed) {
			if (Object.keys(parsed).length !== 1 || !record(parsed.mcpServers)) return error("unsupported_fields");
			const entries = Object.entries(parsed.mcpServers);
			const entry = entries[0];
			if (entries.length !== 1 || !entry || !record(entry[1])) return error("one_server_required");
			[name, parsed] = entry;
		}
		if (!record(parsed)) return error("invalid_json");
		if (Object.keys(parsed).some((key) => key !== "url" && key !== "name" && key !== "type"))
			return error("unsupported_fields");
		if (parsed.type !== undefined && parsed.type !== "http" && parsed.type !== "streamable-http")
			return error("unsupported_fields");
		address = parsed.url;
		name = parsed.name ?? name;
	}
	if (typeof address !== "string" || address.length > 2048) return error("invalid_url");
	try {
		const url = new URL(address);
		if (
			url.protocol !== "https:" ||
			url.username ||
			url.password ||
			url.hash ||
			url.search ||
			!url.hostname.includes(".") ||
			url.hostname.endsWith(".local") ||
			url.hostname.endsWith(".localhost") ||
			/^\d+(?:\.\d+){3}$/.test(url.hostname)
		)
			return error("invalid_url");
		return {
			ok: true,
			name: typeof name === "string" && name.trim() ? name.trim().slice(0, 100) : url.hostname,
			host: url.hostname,
			url: url.href,
		};
	} catch {
		return error("invalid_url");
	}
}
