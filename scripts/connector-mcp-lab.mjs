import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";

const port = 48239,
	host = "127.0.0.1:" + port,
	origin = "http://" + host;
const version = "2025-11-25",
	sessions = new Map();
const statusTool = {
	name: "read_status",
	description: "Read the isolated fixture label. No changes, requests, or writes outside this fixture.",
	inputSchema: { type: "object", properties: {}, additionalProperties: false },
	annotations: { readOnlyHint: true },
};
const telemetry = { starts: 0, closes: 0, calls: 0 };
const json = (res, status, body) => {
	res.writeHead(status, { "Content-Type": "application/json" });
	res.end(JSON.stringify(body));
};
const fail = (res, id, code, message) => json(res, 200, { jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const rootFor = (n) => fs.readFileSync(new URL("./connector-mcp-lab-" + n, import.meta.url));
const known = Object.freeze({ "/": ["text/html", "page.html"], "/lab.js": ["text/javascript", "ui.js"] });
const server = http.createServer(async (req, res) => {
	res.setHeader("Cache-Control", "no-store");
	res.setHeader("X-Content-Type-Options", "nosniff");
	res.setHeader(
		"Content-Security-Policy",
		"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
	);
	if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== origin))
		return res.writeHead(403).end();
	if (req.method === "GET" && known[req.url]) {
		const [type, file] = known[req.url];
		return res.writeHead(200, { "Content-Type": type + "; charset=utf-8" }).end(rootFor(file));
	}
	if (req.url !== "/mcp") return res.writeHead(404).end();
	if (req.headers.origin !== origin) return res.writeHead(403).end();
	const sid = req.headers["mcp-session-id"];
	if (req.method === "DELETE") {
		if (req.headers["mcp-protocol-version"] !== version || !sessions.delete(sid)) return res.writeHead(404).end();
		telemetry.closes++;
		return res.writeHead(204).end();
	}
	if (
		req.method !== "POST" ||
		req.headers["content-type"] !== "application/json" ||
		!req.headers.accept?.includes("application/json") ||
		!req.headers.accept?.includes("text/event-stream")
	)
		return res.writeHead(400).end();
	try {
		let raw = "";
		for await (const b of req) {
			raw += b;
			if (raw.length > 4096) return res.writeHead(413).end();
		}
		const { jsonrpc, id, method, params } = JSON.parse(raw);
		if (jsonrpc !== "2.0") return res.writeHead(400).end();
		const ok = (result) => json(res, 200, { jsonrpc, id, result });
		if (method === "initialize") {
			if (sid || params?.protocolVersion !== version || !params.clientInfo?.name)
				return fail(res, id, -32602, "Invalid initialize");
			// Short, deterministic handshake delay so cancellation is real and reproducible.
			await new Promise((r) => setTimeout(r, 220));
			if (res.destroyed) return;
			const key = randomUUID();
			sessions.set(key, { ready: false });
			telemetry.starts++;
			res.setHeader("MCP-Session-Id", key);
			return ok({
				protocolVersion: version,
				capabilities: { tools: {} },
				serverInfo: { name: "Yonder isolated MCP fixture", version: "1.0.0" },
			});
		}
		if (req.headers["mcp-protocol-version"] !== version) return res.writeHead(400).end();
		const session = sessions.get(sid);
		if (!session) return res.writeHead(404).end();
		if (method === "notifications/initialized") {
			session.ready = true;
			return res.writeHead(202).end();
		}
		if (!session.ready) return fail(res, id, -32000, "Not initialized");
		if (method === "tools/list") return ok({ tools: [statusTool] });
		if (method === "tools/call") {
			if (params?.name !== "read_status" || !params.arguments || Object.keys(params.arguments).length)
				return fail(res, id, -32602, "Only read_status accepts empty arguments");
			telemetry.calls++;
			return ok({ content: [{ type: "text", text: "fixture-ready · no accounts or writes" }] });
		}
		return fail(res, id, -32601, "Unsupported method");
	} catch {
		return res.writeHead(400).end();
	}
});
server.on("close", () => console.log(JSON.stringify(telemetry)));
server.listen(port, "127.0.0.1", () => console.log(origin));
