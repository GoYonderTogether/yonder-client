#!/usr/bin/env node
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
/**
 * The server the end-to-end test runs against: one origin serving the built web app, the API, the
 * realtime socket and the dev file route. That is the same shape a deployment has (one origin, no
 * CORS, cookies work), which is why the test can use a real browser without any test-only switch.
 *
 * It starts the cloud server from `apps/cloud` in-process, then proxies `/v1`, `/files` and `/api`
 * to it and serves `apps/web/dist` for everything else.
 */
import { createServer, request as httpRequest } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const DIST = resolve(process.env.E2E_DIST ?? join(ROOT, "apps/web/dist"));
const PORT = Number(process.env.E2E_PORT ?? 4180);
const API_PORT = Number(process.env.E2E_API_PORT ?? 8090);
const API_ORIGIN = `http://127.0.0.1:${API_PORT}`;
// Dev only: with E2E_AUTOLOGIN_PHONE set, a browser that has no refresh cookie is signed in as that
// phone through the dev SMS log (E2E_API_LOG), so opening the page needs no login.
const AUTOLOGIN_PHONE = process.env.E2E_AUTOLOGIN_PHONE;
// The second, loopback-only review front end may proxy to the existing demo front end.
const RECOVER_DEMO_LOGIN = process.env.E2E_RECOVER_DEMO_LOGIN === "1";
const API_LOG = resolve(process.env.E2E_API_LOG ?? join(ROOT, ".e2e/api.log"));
// Dev only: the code limits are per phone, so the dev database's hits and codes are cleared before each auto login.
const AUTOLOGIN_DB = process.env.E2E_AUTOLOGIN_DATABASE_URL;
const PSQL = process.env.E2E_PSQL ?? "psql";

if (!existsSync(join(DIST, "index.html"))) {
	console.error("apps/web/dist is missing; run `npm run build` first");
	process.exit(1);
}

const CONTENT_TYPES = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".ico": "image/x-icon",
	".json": "application/json; charset=utf-8",
	".webmanifest": "application/manifest+json",
	".woff2": "font/woff2",
};

const server = createServer((incoming, outgoing) => {
	const url = new URL(incoming.url ?? "/", `http://127.0.0.1:${PORT}`);

	if (url.pathname.startsWith("/v1") || url.pathname.startsWith("/files") || url.pathname.startsWith("/api")) {
		if (
			AUTOLOGIN_PHONE &&
			incoming.method === "POST" &&
			url.pathname === "/v1/auth/refresh" &&
			!/(?:^|;\s*)yonder_rt=/u.test(incoming.headers.cookie ?? "")
		) {
			void autoLogin(outgoing).catch(() => proxy(incoming, outgoing, url));
			return;
		}
		proxy(incoming, outgoing, url);
		return;
	}

	void serveStatic(url.pathname, outgoing);
});

async function autoLogin(outgoing) {
	// Several first requests can arrive together; they share one sign-in instead of racing for codes.
	pendingLogin ??= signInDev().finally(() => {
		pendingLogin = null;
	});
	const { headers, body } = await pendingLogin;
	outgoing.writeHead(200, headers);
	outgoing.end(body);
}

let pendingLogin = null;

async function signInDev() {
	const call = (path, body) =>
		fetch(`${API_ORIGIN}${path}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
	const readCodes = async () =>
		[...(await readFile(API_LOG, "utf8").catch(() => "")).matchAll(/code for (\+?\d+) is (\d{6})/gu)]
			.filter((entry) => entry[1] === AUTOLOGIN_PHONE)
			.map((entry) => entry[2]);
	const before = (await readCodes()).length;
	if (AUTOLOGIN_DB)
		await execFileAsync(PSQL, [AUTOLOGIN_DB, "-c", "DELETE FROM rate_limit_hit; DELETE FROM sign_in_code"]);
	if (!(await call("/v1/auth/code", { target: AUTOLOGIN_PHONE, purpose: "sign_in" })).ok) throw new Error("code");
	let code;
	for (let tries = 0; !code && tries < 40; tries += 1) {
		code = (await readCodes())[before];
		if (!code) await new Promise((done) => setTimeout(done, 100));
	}
	const signedIn = await call("/v1/auth/sign-in", { target: AUTOLOGIN_PHONE, code, agreeTerms: true });
	if (!signedIn.ok) throw new Error("sign-in");
	const headers = { "content-type": "application/json" };
	const cookie = signedIn.headers.get("set-cookie");
	if (cookie) headers["set-cookie"] = cookie;
	return { headers, body: await signedIn.text() };
}

function proxy(incoming, outgoing, url, demoRetry = false) {
	const target = new URL(url.pathname + url.search, API_ORIGIN);
	const headers = { ...incoming.headers, host: `127.0.0.1:${API_PORT}` };
	if (demoRetry) {
		delete headers.cookie;
		delete headers.authorization;
		delete headers["content-length"];
		delete headers["transfer-encoding"];
	}
	const upstream = httpRequest(
		{
			hostname: target.hostname,
			port: target.port,
			path: target.pathname + target.search,
			method: incoming.method,
			headers,
		},
		(response) => {
			if (
				RECOVER_DEMO_LOGIN &&
				!demoRetry &&
				incoming.method === "POST" &&
				url.pathname === "/v1/auth/refresh" &&
				response.statusCode === 401 &&
				/(?:^|;\s*)yonder_rt=/u.test(incoming.headers.cookie ?? "")
			) {
				response.resume();
				proxy(incoming, outgoing, url, true);
				return;
			}
			outgoing.writeHead(response.statusCode ?? 502, response.headers);
			response.pipe(outgoing);
		},
	);
	// A browser that closes a tab mid-request resets the connection; that ends this request only.
	incoming.on("error", () => upstream.destroy());
	upstream.on("error", () => {
		outgoing.writeHead(502, { "content-type": "application/json" });
		outgoing.end(JSON.stringify({ error: { code: "internal", message: "the API server is not running" } }));
	});
	if (demoRetry) upstream.end();
	else incoming.pipe(upstream);
}

// The realtime channel is a WebSocket; the same proxy has to carry the upgrade.
server.on("upgrade", (incoming, socket, head) => {
	// Closing a browser context resets its sockets. Without these handlers the reset is an
	// uncaught error and takes the whole test server down, failing every test after it.
	socket.on("error", () => socket.destroy());
	const url = new URL(incoming.url ?? "/", `http://127.0.0.1:${PORT}`);
	const upstream = httpRequest({
		hostname: "127.0.0.1",
		port: API_PORT,
		path: url.pathname + url.search,
		method: incoming.method,
		headers: { ...incoming.headers, host: `127.0.0.1:${API_PORT}` },
	});
	upstream.on("upgrade", (response, upstreamSocket, upstreamHead) => {
		socket.write(
			`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(response.headers)
				.map(([name, value]) => `${name}: ${value}`)
				.join("\r\n")}\r\n\r\n`,
		);
		if (upstreamHead.length > 0) socket.write(upstreamHead);
		upstreamSocket.on("error", () => socket.destroy());
		socket.on("close", () => upstreamSocket.destroy());
		socket.pipe(upstreamSocket);
		upstreamSocket.pipe(socket);
	});
	upstream.on("response", (response) => {
		socket.write(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\n\r\n`);
		socket.destroy();
	});
	upstream.on("error", () => socket.destroy());
	if (head.length > 0) upstream.write(head);
	upstream.end();
});

async function serveStatic(pathname, outgoing) {
	const relative = normalize(decodeURIComponent(pathname)).replace(/^\/+/, "");
	const candidate = resolve(DIST, relative);
	const insideDist = candidate === DIST || candidate.startsWith(`${DIST}/`);
	// Anything that is not a real file is the app's own route; the router decides what to show.
	const file = insideDist && extname(candidate) !== "" ? candidate : join(DIST, "index.html");

	try {
		const body = await readFile(file);
		outgoing.writeHead(200, {
			"content-type": CONTENT_TYPES[extname(file)] ?? "application/octet-stream",
			// Hashed asset names can be cached forever; index.html must not be.
			"cache-control": file.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-store",
		});
		outgoing.end(body);
	} catch {
		outgoing.writeHead(404, { "content-type": "text/plain" });
		outgoing.end("not found");
	}
}

server.listen(PORT, "127.0.0.1", () => {
	console.log(`e2e server on http://127.0.0.1:${PORT} (api ${API_ORIGIN})`);
});
