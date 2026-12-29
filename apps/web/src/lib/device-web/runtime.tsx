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
			if (pending.size >= 4 || recent.size >= 100) return reply(requestId, { ok: false, code: "busy" });
			const ctrl = new AbortController();
			pending.set(requestId, ctrl);
			const done = beginDeviceWork();
			const timer = setTimeout(() => cancel(requestId), expires - now);
			try {
				const result = await executeWeb(input, { owner, requestId, transform, signal: ctrl.signal, downloads });
				if (!active || ctrl.signal.aborted || Date.now() >= expires) return;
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
			downloads.clear();
			void webNative("clear_media", { owner }).catch(() => {});
		};
	}, [context, realtime]);
	return null;
}
