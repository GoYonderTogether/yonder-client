import { type RefObject, useEffect, useState } from "react";
import { webPreviewUrl } from "../lib/document-navigation.ts";

type Bounds = { x: number; y: number; width: number; height: number };
type LoadStatus = "loading" | "ready" | "failed";
type NativeStatus = { requestId: number; url: string; status: LoadStatus };
const OBSTRUCTIONS = '[aria-modal="true"], [role="menu"], [data-pane-drag-shield], dialog[open]';
const LOAD_TIMEOUT = 20_000;
let nextRequestId = Date.now() * 1000;

function visibleBounds(element: HTMLElement | null): Bounds | null {
	if (!element || element.closest("[hidden], [inert]")) return null;
	for (const obstruction of document.querySelectorAll(OBSTRUCTIONS)) {
		if (
			!obstruction.contains(element) &&
			!obstruction.closest("[hidden], [inert]") &&
			obstruction.getClientRects().length
		)
			return null;
	}
	const rect = element.getBoundingClientRect();
	const dock = element.closest("[data-detail-dock]")?.getBoundingClientRect();
	const x = Math.ceil(Math.max(0, rect.left, dock?.left ?? 0));
	const y = Math.ceil(Math.max(0, rect.top, dock?.top ?? 0));
	const width = Math.floor(Math.min(window.innerWidth, rect.right, dock?.right ?? Infinity)) - x;
	const height = Math.floor(Math.min(window.innerHeight, rect.bottom, dock?.bottom ?? Infinity)) - y;
	return width > 0 && height > 0 ? { x, y, width, height } : null;
}

export function useExternalWebview(slot: RefObject<HTMLElement | null>, url: string, attempt: number) {
	const [view, setView] = useState<{ attempt: number; url: string; status: LoadStatus }>();
	useEffect(() => {
		const requestId = ++nextRequestId;
		let disposed = false;
		let creating = false;
		let created = false;
		let status: LoadStatus = "loading";
		let destination = url;
		let frame = 0;
		let timer = 0;
		let lastBounds = "null";
		let unlisten: (() => void) | undefined;
		let invoke: typeof import("@tauri-apps/api/core").invoke | undefined;
		let observed: HTMLElement | null = null;
		const close = () => invoke?.("close_external_preview", { requestId }).catch(() => undefined);
		const update = (next: LoadStatus) => {
			if (disposed || status === "failed") return;
			status = next;
			window.clearTimeout(timer);
			if (next === "loading") timer = window.setTimeout(() => update("failed"), LOAD_TIMEOUT);
			setView({ attempt, url: destination, status: next });
			schedule();
		};
		const resize = new ResizeObserver(schedule);
		const mutations = new MutationObserver(schedule);
		function schedule() {
			if (disposed || frame) return;
			frame = requestAnimationFrame(() => {
				frame = 0;
				reconcile();
			});
		}
		function reconcile() {
			if (observed !== slot.current) {
				resize.disconnect();
				observed = slot.current;
				if (observed) resize.observe(observed);
				const dock = observed?.closest("[data-detail-dock]");
				if (dock) resize.observe(dock);
			}
			if (!invoke || status === "failed") {
				if (created && lastBounds !== "null") {
					lastBounds = "null";
					void invoke?.("set_external_preview_bounds", { requestId, bounds: null }).catch(() => close());
				}
				return;
			}
			const bounds = visibleBounds(slot.current);
			if (!creating && !created && bounds) {
				creating = true;
				update("loading");
				void invoke("open_external_preview", { requestId, url, bounds }).then(
					() => {
						if (disposed) return close();
						created = true;
						schedule();
					},
					() => update("failed"),
				);
				return;
			}
			if (!created || (status === "loading" && lastBounds === "null")) return;
			const current = JSON.stringify(bounds);
			if (current === lastBounds) return;
			lastBounds = current;
			void invoke("set_external_preview_bounds", { requestId, bounds }).catch(() => {
				void close();
				update("failed");
			});
		}
		mutations.observe(document.body, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ["aria-modal", "hidden", "inert", "open"],
		});
		window.addEventListener("resize", schedule);
		window.addEventListener("scroll", schedule, true);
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
				schedule();
			})
			.catch(() => update("failed"));
		return () => {
			disposed = true;
			cancelAnimationFrame(frame);
			window.clearTimeout(timer);
			window.removeEventListener("resize", schedule);
			window.removeEventListener("scroll", schedule, true);
			mutations.disconnect();
			resize.disconnect();
			unlisten?.();
			if (created) void close();
		};
	}, [slot, url, attempt]);
	return view?.attempt === attempt ? view : { url, status: "loading" as const };
}
