import type { ApiClient } from "@yonder/api-client";

import type { RealtimeConnection } from "./realtime/connection.ts";

const actions = [
	"login",
	"device_grant",
	"photo_choose",
	"photo_retry",
	"message_queue",
	"message_ack",
	"recording_start",
	"recording_stop",
	"recording_settle",
] as const;
const outcomes = ["started", "success", "failed", "cancelled"] as const;
type Action = (typeof actions)[number];
type Outcome = (typeof outcomes)[number];
const endpoint = "/v1/product-events";
type Consent = { enabled: boolean; epoch?: string };
type Status = "loading" | "off" | "on" | "saving" | "unavailable" | "failed";
type Run = {
	client: Pick<ApiClient, "request">;
	shell: boolean;
	abort: AbortController;
	session?: string;
	epoch?: string;
	pending?: boolean;
	reading?: AbortController;
	seq: number;
	saving?: boolean;
};

function device(shell: boolean) {
	if (!shell) return "web";
	const ua = navigator.userAgent;
	if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return "tablet";
	if (/iPhone/i.test(ua)) return "iphone";
	if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? "android" : "tablet";
	if (/Macintosh|Mac OS X/i.test(ua)) return "mac";
	if (/Windows/i.test(ua)) return "windows";
	return "web";
}

function network() {
	if (navigator.onLine === false) return "offline";
	const type = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection?.effectiveType;
	if (type === "slow-2g" || type === "2g" || type === "3g") return "weak";
	return type === "4g" ? "normal" : "unknown";
}

// One signed-in client per window. No persisted identifiers, replay queue or event payload from callers.
let current: Run | undefined;
let status: Status = "loading";
const listeners = new Set<() => void>();
export function subscribeConsent(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
export const consentStatus = () => status;
function setStatus(next: Status) {
	status = next;
	for (const listener of listeners) listener();
}

export function watchProductConsent(
	client: Run["client"],
	realtime: Pick<RealtimeConnection, "subscribe" | "subscribeEvents" | "status">,
) {
	const refresh = () => {
		if (current?.client === client) void updateConsent();
	};
	const events = realtime.subscribeEvents((event) => {
		if (event.type === "devices.changed") refresh();
	});
	const connection = realtime.subscribe(() => {
		if (realtime.status === "open") refresh();
	});
	const visible = () => {
		if (document.visibilityState === "visible") refresh();
	};
	document.addEventListener("visibilitychange", visible);
	window.addEventListener("yonder-foreground", visible);
	window.addEventListener("online", refresh);
	return () => {
		events();
		connection();
		document.removeEventListener("visibilitychange", visible);
		window.removeEventListener("yonder-foreground", visible);
		window.removeEventListener("online", refresh);
	};
}

function stopCapture(run: Run) {
	run.abort.abort();
	run.abort = new AbortController();
	delete run.session;
	delete run.epoch;
	run.seq = 0;
}

export function endProductSession(client: Run["client"]) {
	if (current?.client !== client) return;
	current.reading?.abort();
	current.abort.abort();
	current = undefined;
	setStatus("loading");
}

export function startProductSession(client: Run["client"], shell: boolean, login: boolean) {
	current?.reading?.abort();
	current?.abort.abort();
	current = { client, shell, seq: 0, abort: new AbortController() };
	setStatus("loading");
	void updateConsent(undefined, login);
}

export async function updateConsent(enabled?: boolean, login = false) {
	const run = current;
	if (!run) return;
	if (run.saving) {
		if (enabled === undefined) run.pending = true;
		return;
	}
	run.reading?.abort();
	const request = new AbortController();
	run.reading = request;
	run.saving = enabled !== undefined;
	if (run.saving) {
		stopCapture(run);
		setStatus("saving");
	} else if (status !== "on" && status !== "off") setStatus("loading");
	try {
		const result = await run.client.request<Consent>(`${endpoint}/consent`, {
			signal: request.signal,
			...(enabled === undefined ? {} : { method: "PUT", body: { enabled } }),
		});
		if (run !== current || request.signal.aborted) return;
		if (typeof result?.enabled !== "boolean" || (enabled !== undefined && result.enabled !== enabled))
			throw new Error("invalid_consent");
		if (result.enabled) {
			if (typeof result.epoch !== "string" || !result.epoch.trim()) throw new Error("missing_epoch");
			if (run.epoch !== result.epoch) {
				stopCapture(run);
				run.epoch = result.epoch;
				run.session = crypto.randomUUID();
			}
		} else stopCapture(run);
		setStatus(result.enabled ? "on" : "off");
		if (result.enabled && login) productEvent("login", "success");
	} catch {
		if (run !== current || request.signal.aborted) return;
		stopCapture(run);
		setStatus(enabled === undefined ? "unavailable" : "failed");
	} finally {
		if (run === current && run.reading === request) {
			delete run.reading;
			run.saving = false;
			if (run.pending) {
				delete run.pending;
				void updateConsent();
			}
		}
	}
}

export function productEvent(action: Action, result: Outcome) {
	const run = current;
	if (!run?.session || !run.epoch || !actions.includes(action) || !outcomes.includes(result)) return;
	try {
		const signal = run.abort.signal;
		const body = {
			epoch: run.epoch,
			session: run.session,
			seq: ++run.seq,
			device: device(run.shell),
			network: network(),
			action,
			result,
		};
		void run.client.request(endpoint, { method: "POST", body, signal, retried: true }).catch((error: unknown) => {
			if (!signal.aborted && run === current && (error as { status?: number } | null)?.status === 403) {
				stopCapture(run);
				setStatus("off");
			}
		});
	} catch {
		// Optional diagnostics must never change the action's result.
	}
}

// Bind the completion to the consent and account that were active at the start.
export function beginProductAction(action: Action) {
	const finish = captureProductEvent(action);
	finish("started");
	return finish;
}

export function captureProductEvent(action: Action) {
	const run = current;
	const session = run?.session;
	return (result: Outcome) => {
		if (session && run === current && session === run?.session) productEvent(action, result);
	};
}
