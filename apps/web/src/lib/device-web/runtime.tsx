import type { DeviceWebReadResult, ServerEvent } from "@yonder/protocol";
import { useData } from "@yonder/ui-data";
import { useEffect } from "react";
import { beginDeviceWork } from "../device-work.ts";
import { useLocalFilesContext } from "../local-files.ts";
import { type DownloadCache, executeWeb, webNative } from "./execute.ts";

export function DeviceWebRuntime() {
	const context = useLocalFilesContext();
	const { realtime } = useData();
	useEffect(() => {
		if (!context) return;
		const { ownerId: owner, deviceId } = context;
		let active = true;
		let ready = false;
		let transform = false;
		const pending = new Map<string, AbortController>();
		const downloads: DownloadCache = new Map();
		const recent = new Map<string, { expires: number; result: DeviceWebReadResult }>();
		// A reconnect may retry an export until the original deadline. Discard heavy results
		// under pressure, but never execute an evicted request a second time.
		const evicted = new Map<string, number>();
		function advertise() {
			if (active && ready && realtime.status === "open") realtime.send({ type: "web_read.ready", version: 1 });
		}
		function cancel(requestId: string) {
			const ctrl = pending.get(requestId);
			if (!ctrl) return;
			ctrl.abort();
			void webNative("cancel", { requestId }).catch(() => {});
		}
		function reply(requestId: string, result: DeviceWebReadResult) {
			if (active && realtime.status === "open") realtime.send({ type: "web_read.result", requestId, result });
		}
		async function run(req: Extract<ServerEvent, { type: "web_read.request" }>) {
			const { requestId, input } = req;
			if (
				!active ||
				!ready ||
				req.deviceId !== deviceId ||
				typeof requestId !== "string" ||
				!/^[a-zA-Z0-9_-]{1,128}$/.test(requestId) ||
				pending.has(requestId)
			)
				return;
			const expires = Date.parse(req.expiresAt);
			const now = Date.now();
			if (!Number.isFinite(expires) || expires <= now || expires - now > 300000)
				return reply(requestId, { ok: false, code: "timeout" });
			for (const [id, item] of recent) if (item.expires <= now) recent.delete(id);
			const cached = recent.get(requestId);
			if (cached) return reply(requestId, cached.result);
			for (const [id, expiry] of evicted) if (expiry <= now) evicted.delete(id);
			if (evicted.has(requestId)) return reply(requestId, { ok: false, code: "result_expired" });
			if (pending.size >= 12) return reply(requestId, { ok: false, code: "busy" });
			const ctrl = new AbortController();
			pending.set(requestId, ctrl);
			const done = beginDeviceWork();
			const timer = setTimeout(() => cancel(requestId), expires - now);
			try {
				const result = await executeWeb(input, { owner, requestId, transform, signal: ctrl.signal, downloads });
				if (!active || ctrl.signal.aborted || Date.now() >= expires) return;
				if (recent.size >= 100) {
					const first = recent.entries().next().value;
					if (first) {
						recent.delete(first[0]);
						evicted.set(first[0], first[1].expires);
					}
				}
				recent.set(requestId, { expires, result });
				reply(requestId, result);
			} finally {
				clearTimeout(timer);
				pending.delete(requestId);
				done();
			}
		}
		const off = realtime.subscribeEvents((event) => {
			if (event.type === "web_read.request") void run(event);
			if (event.type === "web_read.cancel") cancel(event.requestId);
		});
		const unsubscribe = realtime.subscribe(advertise);
		void webNative<{ version: number; transform: boolean }>("ready", {})
			.then((info) => {
				if (info.version !== 1) return;
				ready = true;
				transform = info.transform;
				advertise();
			})
			.catch(() => {});
		return () => {
			active = false;
			off();
			unsubscribe();
			for (const id of pending.keys()) cancel(id);
			recent.clear();
			evicted.clear();
			downloads.clear();
			void webNative("clear_media", { owner }).catch(() => {});
		};
	}, [context, realtime]);
	return null;
}
