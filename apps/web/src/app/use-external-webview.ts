import { type RefObject, useEffect, useState } from "react";
import { webPreviewUrl } from "../lib/document-navigation.ts";
import { type BrowserBounds, watchBrowserBounds } from "./webview-bounds.ts";

type LoadStatus = "loading" | "ready" | "failed";
type NativeStatus = { requestId: number; url: string; status: LoadStatus };
const LOAD_TIMEOUT = 20_000;
let nextRequestId = Date.now() * 1000;

export function useExternalWebview(
	inlineSlot: RefObject<HTMLElement | null>,
	dialogSlot: RefObject<HTMLElement | null>,
	url: string,
	attempt: number,
) {
	const [view, setView] = useState<{ attempt: number; source: string; url: string; status: LoadStatus }>();
	useEffect(() => {
		const requestId = ++nextRequestId;
		let disposed = false;
		let creating = false;
		let created = false;
		let positioning = false;
		let status: LoadStatus = "loading";
		let destination = url;
		let timer = 0;
		let lastBounds = "null";
		let unlisten: (() => void) | undefined;
		let invoke: typeof import("@tauri-apps/api/core").invoke | undefined;
		const close = () => invoke?.("close_external_preview", { requestId }).catch(() => undefined);
		const update = (next: LoadStatus) => {
			if (disposed || status === "failed") return;
			status = next;
			window.clearTimeout(timer);
			if (next === "loading") timer = window.setTimeout(() => update("failed"), LOAD_TIMEOUT);
			setView({ attempt, source: url, url: destination, status: next });
			boundsWatch.schedule();
		};
		const boundsWatch = watchBrowserBounds(() => dialogSlot.current ?? inlineSlot.current, reconcile);
		function position(bounds: BrowserBounds | null) {
			if (!invoke || positioning) return;
			const current = JSON.stringify(bounds);
			if (current === lastBounds) return;
			positioning = true;
			lastBounds = current;
			void invoke("set_external_preview_bounds", { requestId, bounds })
				.catch(() => {
					void close();
					update("failed");
				})
				.finally(() => {
					positioning = false;
					boundsWatch.schedule();
				});
		}
		function reconcile(bounds: BrowserBounds | null) {
			if (!invoke) return;
			if (status === "failed") {
				if (created) position(null);
				return;
			}
			if (!creating && !created && bounds) {
				creating = true;
				update("loading");
				void invoke("open_external_preview", { requestId, url, bounds }).then(
					() => {
						if (disposed) return close();
						created = true;
						boundsWatch.schedule();
					},
					() => update("failed"),
				);
				return;
			}
			if (!created || (status === "loading" && lastBounds === "null")) return;
			position(bounds);
		}
		void Promise.all([import("@tauri-apps/api/core"), import("@tauri-apps/api/event")])
			.then(async ([core, events]) => {
				if (disposed) return;
				const stop = await events.listen<NativeStatus>("desktop:external-preview-status", ({ payload }) => {
					if (payload.requestId !== requestId) return;
					destination = webPreviewUrl(payload.url)?.href ?? destination;
					update(payload.status);
				});
				if (disposed) return stop();
				unlisten = stop;
				invoke = core.invoke;
				boundsWatch.schedule();
			})
			.catch(() => update("failed"));
		return () => {
			disposed = true;
			window.clearTimeout(timer);
			boundsWatch.stop();
			unlisten?.();
			if (created) void close();
		};
	}, [inlineSlot, dialogSlot, url, attempt]);
	return view?.attempt === attempt && view.source === url ? view : { url, status: "loading" as const };
}
