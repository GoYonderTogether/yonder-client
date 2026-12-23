import { randomUUID } from "node:crypto";
import { loadConfig } from "./config.mjs";

// Only an explicit, completed CLI login registers grants. Daemon activity is not user input.
export async function reportHeadlessLogin(token, serverUrl) {
	if (!token) return;
	try {
		const config = await loadConfig();
		if (!serverUrl || config?.serverUrl !== serverUrl || config.accessToken !== token) return;
		const url = new URL(`${serverUrl.replace(/\/$/, "")}/v1/product-events`);
		const options = {
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
			redirect: "error",
			signal: AbortSignal.timeout(1200),
		};
		const consent = await fetch(`${url}/consent`, options);
		if (!consent.ok) return;
		const grant = await consent.json();
		const epoch = grant?.epoch;
		if (
			grant?.enabled !== true ||
			typeof epoch !== "string" ||
			!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(epoch)
		)
			return;
		const session = randomUUID();
		const device = process.platform === "darwin" ? "mac" : process.platform === "win32" ? "windows" : "linux-headless";
		let seq = 0;
		for (const action of ["login", "device_grant"]) {
			const current = await loadConfig();
			if (current?.accessToken !== token || current.serverUrl !== config.serverUrl) return;
			const body = { epoch, session, seq: ++seq, device, network: "unknown", action, result: "success" };
			const response = await fetch(url, { ...options, method: "POST", body: JSON.stringify(body) });
			await response.body?.cancel();
			if (!response.ok) return;
		}
	} catch {
		// No retries, deferred uploads, or changes to the CLI outcome.
	}
}
