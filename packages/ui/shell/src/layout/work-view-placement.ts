import { type RefObject, useLayoutEffect, useState } from "react";

const SURFACE = "[data-work-views-area]";
const HEADERS = "[data-frame-header], [data-floating-frame-leading], [data-floating-frame-trailing]";
const DOCKS = "[data-native-composer], [data-mobile-dock]";
const BLOCKERS = [
	"[data-chat-agent-avatar]",
	"[data-chat-agent-name]",
	"[data-chat-agent-task]",
	"[data-floating-status] > *",
	"[data-chat-jump-latest]",
	"[data-detail-dock]",
].join(", ");
const MODALS = '[aria-modal="true"], dialog[open]:not([role="presentation"])';
const HIT_POINTS = [
	[0.12, 0.12],
	[0.88, 0.12],
	[0.5, 0.5],
	[0.12, 0.88],
	[0.88, 0.88],
] as const;

type Position = {
	x: number;
	y: number;
	edge: "left" | "right";
	rise: boolean;
	maxWidth: number;
	maxHeight: number;
};

function visibleRect(element: Element) {
	if (element.closest("[hidden], [inert]") || getComputedStyle(element).visibility === "hidden") return;
	const rect = element.getBoundingClientRect();
	if (rect.width > 0 && rect.height > 0) return rect;
}

function intersects(a: DOMRect, b: DOMRect) {
	return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function coversMessage(x: number, y: number, width: number, height: number) {
	// Hit-test only a candidate rectangle, keeping scroll work independent of chat history size.
	return HIT_POINTS.some(([p, q]) =>
		document.elementsFromPoint(x + p * width, y + q * height).some((node) => node.closest(".message-bubble")),
	);
}

export function useWorkViewPlacement(
	host: RefObject<HTMLElement | null>,
	safe: RefObject<HTMLElement | null>,
	trigger: RefObject<HTMLElement | null>,
	phone: boolean,
	blocked: boolean,
) {
	const [position, setPosition] = useState<Position | null>(null);
	useLayoutEffect(() => {
		const overlay = host.current;
		const safeRegion = safe.current;
		const button = trigger.current;
		const shell = overlay?.parentElement;
		if (!overlay || !safeRegion || !button || !shell || blocked) {
			setPosition(null);
			return;
		}
		let frame = 0;
		let lastAnchor: string | undefined;
		let reservation: { element: HTMLElement; layout: string } | undefined;
		let watched = new Set<Element>();
		const resize = new ResizeObserver(schedule);
		const mutations = new MutationObserver(schedule);
		function schedule() {
			if (!frame) frame = requestAnimationFrame(measure);
		}
		function release() {
			reservation?.element.removeAttribute("data-work-views-reserved");
			reservation?.element.style.removeProperty("--work-views-reserve");
			reservation = undefined;
		}
		function measure() {
			frame = 0;
			if (!overlay || !safeRegion || !button || !shell) return;
			const area = Array.from(shell.querySelectorAll<HTMLElement>(SURFACE)).reverse().find(visibleRect);
			const surface = area && visibleRect(area);
			const modal = Array.from(document.querySelectorAll(MODALS)).some(visibleRect);
			const headers = area ? Array.from(area.querySelectorAll(HEADERS)) : [];
			const docks = Array.from(shell.querySelectorAll(DOCKS));
			const obstacles = Array.from(shell.querySelectorAll(BLOCKERS));
			const current = new Set<Element>([shell, safeRegion, button, ...headers, ...docks, ...obstacles]);
			if (area) current.add(area);
			for (const old of watched) if (!current.has(old)) resize.unobserve(old);
			for (const next of current) if (!watched.has(next)) resize.observe(next);
			watched = current;
			if (!area || !surface || modal) {
				release();
				return setPosition(null);
			}

			const inset = safeRegion.getBoundingClientRect();
			const hostRect = overlay.getBoundingClientRect();
			const buttonRect = button.getBoundingClientRect();
			const gap = Number.parseFloat(getComputedStyle(safeRegion).paddingTop) || 0;
			const width = buttonRect.width;
			const height = buttonRect.height;
			const left = Math.max(surface.left, inset.left) + gap;
			const right = Math.min(surface.right, inset.right) - gap;
			const baseTop = Math.max(surface.top, inset.top) + gap;
			const baseBottom = Math.min(surface.bottom, inset.bottom) - gap;
			const top = Math.max(baseTop, ...headers.map(visibleRect).map((rect) => (rect ? rect.bottom + gap : baseTop)));
			const bottom = Math.min(
				baseBottom,
				...docks.map(visibleRect).map((rect) => (rect && intersects(rect, surface) ? rect.top - gap : baseBottom)),
			);
			const flow = area.querySelector("[data-frame-header]")?.parentElement ?? area;
			const layout = [left, right, top, bottom, width, height].join(",");
			if (reservation && (reservation.element !== flow || reservation.layout !== layout)) {
				release();
				schedule();
				return;
			}
			const occupied = obstacles.flatMap((node) => {
				const rect = visibleRect(node);
				return rect ? [rect] : [];
			});
			const corners = {
				topRight: { key: "top-right", edge: "right" as const, x: right - width, y: top },
				topLeft: { key: "top-left", edge: "left" as const, x: left, y: top },
				bottomRight: { key: "bottom-right", edge: "right" as const, x: right - width, y: bottom - height },
				bottomLeft: { key: "bottom-left", edge: "left" as const, x: left, y: bottom - height },
			};
			const shifted = { ...corners.topRight, key: "below-right" };
			for (const rect of [...occupied].sort((a, b) => a.top - b.top)) {
				if (intersects(new DOMRect(shifted.x, shifted.y, width, height), rect)) shifted.y = rect.bottom + gap;
			}
			const candidates = phone
				? [corners.topRight, shifted, corners.topLeft, corners.bottomRight]
				: [corners.topRight, corners.topLeft, corners.bottomRight, corners.bottomLeft, shifted];
			const clear = ({ x, y }: { x: number; y: number }) =>
				x >= left &&
				x + width <= right &&
				y >= top &&
				y + height <= bottom &&
				occupied.every((rect) => !intersects(new DOMRect(x, y, width, height), rect)) &&
				!coversMessage(x, y, width, height);
			const anchor = reservation
				? undefined
				: (candidates.find((item) => item.key === lastAnchor && clear(item)) ?? candidates.find(clear));
			const chosen = anchor ?? { ...corners.topRight, key: "reserved" };
			if (!anchor) {
				if (right - left < width || bottom - top < height) return setPosition(null);
				if (!reservation) {
					flow.setAttribute("data-work-views-reserved", "");
					flow.style.setProperty("--work-views-reserve", `${height + gap}px`);
					reservation = { element: flow, layout };
				}
			}
			lastAnchor = chosen.key;
			const below = bottom - chosen.y - height - gap;
			const above = chosen.y - top - gap;
			const maxWidth = chosen.edge === "right" ? chosen.x + width - left : right - chosen.x;
			const rise = below < above;
			const next = {
				x: Math.round(chosen.x - hostRect.left),
				y: Math.round(chosen.y - hostRect.top),
				edge: chosen.edge,
				rise,
				maxWidth: Math.floor(maxWidth),
				maxHeight: Math.max(0, Math.floor(rise ? above : below)),
			};
			setPosition((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
		}
		mutations.observe(document.body, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ["hidden", "inert", "aria-modal", "open"],
		});
		document.addEventListener("scroll", schedule, { capture: true, passive: true });
		window.addEventListener("resize", schedule);
		measure();
		return () => {
			resize.disconnect();
			mutations.disconnect();
			cancelAnimationFrame(frame);
			document.removeEventListener("scroll", schedule, true);
			window.removeEventListener("resize", schedule);
			release();
		};
	}, [host, safe, trigger, phone, blocked]);
	return blocked ? null : position;
}
