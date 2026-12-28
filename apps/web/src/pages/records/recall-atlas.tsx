import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { project } from "./recall-projection.ts";

type Projection = ReturnType<typeof project>;
type Label = { lng: number; lat: number; name: string; rank: number };
type Layer = "water" | "park" | "river" | "minor" | "main" | "highway";
export interface Atlas {
	west: number;
	east: number;
	north: number;
	south: number;
	layers: Partial<Record<Layer, Path2D>>;
	labels: Label[];
}

/** This is a fixed, optional local vector asset. Neither the request nor the
 * attribution link varies with the records, selected location or viewport. */
async function loadAtlas(signal: AbortSignal): Promise<Atlas | null> {
	if (typeof Path2D === "undefined") return null;
	const response = await fetch("/atlas.json", {
		mode: "same-origin",
		redirect: "error",
		referrerPolicy: "no-referrer",
		signal,
	});
	if (!response.ok) return null;
	const { west, east, north, south, layers, labels } = await response.json();
	if (![west, east, north, south].every(Number.isFinite) || !(west < east && south < north) || !layers) return null;
	const paths: Atlas["layers"] = {};
	for (const key of ["park", "water", "river", "minor", "main", "highway"] as const) {
		if (typeof layers[key] === "string" && layers[key].length > 0) paths[key] = new Path2D(layers[key]);
	}
	if (!Object.keys(paths).length) return null;
	const names: Label[] = Array.isArray(labels)
		? labels.filter(
				(l) =>
					Number.isFinite(l?.lng) &&
					Number.isFinite(l?.lat) &&
					typeof l?.name === "string" &&
					[0, 1, 2].includes(l.rank),
			)
		: [];
	return { west, east, north, south, layers: paths, labels: names.sort((a, b) => a.rank - b.rank) };
}

type Box = { x: number; y: number; w: number; h: number };
function drawLabels(
	ctx: CanvasRenderingContext2D,
	labels: Label[],
	projection: Projection,
	left: number,
	top: number,
	background: string,
	ink: string,
) {
	const { pins, width, height, zoom, locate } = projection;
	const boxes: Box[] = pins.map(({ x, y }) => ({ x: x - left, y: y - top, w: 38, h: 38 }));
	boxes.push(
		{ x: width - 25, y: height - 72, w: 30, h: 76 },
		{ x: width / 2, y: height - 12, w: width / 2, h: 18 },
		{ x: 20, y: 16, w: 22, h: 18 },
	);
	ctx.lineJoin = "round";
	ctx.lineWidth = 3;
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.strokeStyle = background;
	ctx.fillStyle = ink;
	let remaining = Math.min(zoom === 1 ? 7 : 20, Math.ceil((width * height) / (zoom === 1 ? 22500 : 13000)));
	for (const { name, lng, lat, rank } of labels) {
		const point = locate(lng, lat);
		const x = point.x - left;
		const y = point.y - top;
		if (x < 10 || y < 12 || x > width - 10 || y > height - 12) continue;
		ctx.font = rank === 0 ? "600 17px system-ui" : rank === 1 ? "500 14px system-ui" : "12px system-ui";
		const w = ctx.measureText(name).width / 2 + 6;
		if (x < w || x > width - w || boxes.some((b) => Math.abs(b.x - x) < b.w + w && Math.abs(b.y - y) < b.h + 12))
			continue;
		boxes.push({ x, y, w: w + 10, h: 18 });
		ctx.globalAlpha = 0.9;
		ctx.strokeText(name, x, y);
		ctx.globalAlpha = rank === 2 ? 0.59 : 0.76;
		ctx.fillText(name, x, y);
		if (--remaining === 0) break;
	}
}

/** The source paths span [0, 10000] on both axes. Scale them independently
 * using the very same projection as the pins. Only rasterize the viewport. */
function draw(
	ctx: CanvasRenderingContext2D,
	atlas: Atlas,
	projection: Projection,
	pane: HTMLDivElement,
	ratio: number,
) {
	const { width, height, zoom, locate } = projection;
	const left = pane.scrollLeft;
	const top = pane.scrollTop;
	const nw = locate(atlas.west, atlas.north);
	const se = locate(atlas.east, atlas.south);
	const sx = (se.x - nw.x) / 10000;
	const sy = (se.y - nw.y) / 10000;
	const theme = getComputedStyle(ctx.canvas);
	const color = (token: string) => theme.getPropertyValue(`--color-${token}`).trim();
	const base = color("bg-base");
	const ink = color("text-primary");
	const dark = document.documentElement.dataset.theme === "dark";
	ctx.save();
	ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
	ctx.fillStyle = base;
	ctx.fillRect(0, 0, width, height);
	ctx.fillStyle = color("bg-subtle");
	ctx.fillRect(0, 0, width, height);
	ctx.save();
	ctx.translate(nw.x - left, nw.y - top);
	ctx.scale(sx, sy);
	const paths = atlas.layers;
	function material(path: Path2D | undefined, paint: string, opacity: number, stroke = 0) {
		if (!path) return;
		ctx.globalAlpha = opacity;
		if (stroke) {
			ctx.strokeStyle = paint;
			ctx.lineWidth = stroke / Math.sqrt(sx * sy);
			ctx.stroke(path);
		} else {
			ctx.fillStyle = paint;
			ctx.fill(path);
		}
	}
	const road = dark ? ink : base;
	const roadScale = Math.min(2, zoom ** 0.28);
	material(paths.park, color("memory-place"), 0.22);
	material(paths.water, color("accent"), 0.23);
	material(paths.river, color("accent"), 0.27, 1.5 * roadScale);
	if (zoom >= 2) material(paths.minor, road, dark ? 0.09 : 0.7, 0.65 * roadScale);
	material(paths.main, road, dark ? 0.2 : 0.98, 1.35 * roadScale);
	material(paths.highway, road, dark ? 0.2 : 0.96, 3.1 * roadScale);
	material(paths.highway, color("bot-star"), 0.46, 1.75 * roadScale);
	ctx.restore();
	drawLabels(ctx, atlas.labels, projection, left, top, base, ink);
	ctx.restore();
}

export function LocalAtlas({
	projection,
	view,
	onReady,
}: {
	projection: Projection;
	view: RefObject<HTMLDivElement | null>;
	onReady?: ((atlas: Atlas) => void) | undefined;
}) {
	const [atlas, setAtlas] = useState<Atlas | null>(null);
	const canvas = useRef<HTMLCanvasElement>(null);
	useEffect(() => {
		const request = new AbortController();
		void loadAtlas(request.signal)
			.then((data) => {
				if (!request.signal.aborted) setAtlas(data);
			})
			.catch(() => {
				/* No local map. Keep the location-only view. */
			});
		return () => request.abort();
	}, []);
	useEffect(() => {
		if (atlas) onReady?.(atlas);
	}, [atlas, onReady]);
	const { width, height, zoom, locate } = projection;
	const nw = atlas && locate(atlas.west, atlas.north);
	const se = atlas && locate(atlas.east, atlas.south);
	const available = !!(nw && se && nw.x < se.x && nw.x < width * zoom && nw.y < height * zoom && se.x > 0 && se.y > 0);
	useLayoutEffect(() => {
		const pane = view.current;
		const node = canvas.current;
		const ctx = node?.getContext("2d");
		if (!available || !atlas || !pane || !node || !ctx) return;
		const ratio = Math.min(window.devicePixelRatio || 1, 2);
		node.width = Math.round(width * ratio);
		node.height = Math.round(height * ratio);
		let frame = 0;
		const paint = () => {
			frame = 0;
			draw(ctx, atlas, projection, pane, ratio);
		};
		const schedule = () => {
			if (!frame) frame = requestAnimationFrame(paint);
		};
		paint();
		pane.addEventListener("scroll", schedule, { passive: true });
		const theme = new MutationObserver(schedule);
		theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
		return () => {
			pane.removeEventListener("scroll", schedule);
			cancelAnimationFrame(frame);
			theme.disconnect();
		};
	}, [atlas, available, view, projection, width, height]);
	return available ? (
		<>
			<canvas ref={canvas} className="recall-map-canvas" />
			<a
				className="recall-map-attribution"
				target="_blank"
				rel="noopener noreferrer"
				href="https://www.openstreetmap.org/copyright"
			>
				© OpenStreetMap
			</a>
		</>
	) : null;
}
