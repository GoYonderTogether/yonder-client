import { describe, expect, it } from "vitest";
import { previewMcpImport } from "../../../../../../scripts/connector-mcp-import-preview.ts";

describe("local custom MCP preview", () => {
	it("uses the same normalized destination for a link and one wrapped entry", () => {
		const link = previewMcpImport("https://example.test/mcp", "link");
		const json = previewMcpImport('{"mcpServers":{"example.test":{"url":"https://example.test/mcp"}}}', "json");
		expect(json).toEqual(link);
	});

	it("rejects commands, credentials, unsupported transports, and multiple entries", () => {
		for (const raw of [
			'{"url":"https://example.test/mcp","env":{"TOKEN":"test-secret"}}',
			'{"command":"example","args":[]}',
			'{"url":"https://example.test/mcp","headers":{"Authorization":"test-secret"}}',
			'{"url":"https://example.test/mcp","type":"sse"}',
		])
			expect(previewMcpImport(raw, "json")).toEqual({ ok: false, error: "unsupported_fields" });
		expect(previewMcpImport('{"mcpServers":{"one":{},"two":{}}}', "json")).toEqual({
			ok: false,
			error: "one_server_required",
		});
	});

	it("rejects secret-bearing URLs and local IP/hostname input before showing the preview", () => {
		for (const raw of [
			"https://u:test-secret@example.test/mcp",
			"https://example.test/mcp?token=test-secret",
			"http://example.test/mcp",
			"https://127.1",
			"https://localhost:9876/mcp",
			"https://device.local/mcp",
			"https://[::1]/mcp",
		])
			expect(previewMcpImport(raw, "link")).toEqual({ ok: false, error: "invalid_url" });
	});
});
