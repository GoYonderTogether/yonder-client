import type { RecordMapResult } from "@yonder/protocol";
import { IconButton, Spinner } from "@yonder/ui-components";
import { useApi } from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { Layers, Minus, Plus } from "lucide-react";
import {
	type PointerEvent,
	type ReactNode,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useTranslation } from "react-i18next";
import { type Atlas, LocalAtlas } from "./recall-atlas.tsx";
import type { Place } from "./recall-projection.ts";
import { type Camera, mapProjection, type Point } from "./record-map-projection.ts";
import "./recall-map.css";
import "./record-map.css";

// Scope the grant to one mounted view. No saved preference, prefetch or background POI lookup.
export function useMapAccess(searchable = false, onEnable?: () => void) {
	const { t } = useTranslation();
	const [online, setOnline] = useState(false);
	const [request, setRequest] = useState<(() => void) | null>(null);
	function ask(after: () => void) {
		if (online) after();
		else setRequest(() => after);
	}
	function disable() {
		setRequest(null);
		setOnline(false);
	}
	const button = (
		<>
			<button
				type="button"
				className="record-map-layer"
				aria-pressed={online}
				onClick={() => (online ? disable() : ask(() => onEnable?.()))}
			>
				<Layers size={15} aria-hidden />
				{t(online ? "recall.picker.off" : "recall.picker.online")}
			</button>
			{request && (
				<ConfirmDialog
					open
					title={t("recall.picker.allow")}
					tone="primary"
					body={t(searchable ? "recall.picker.discloseSearch" : "recall.picker.disclose")}
					confirmLabel={t("recall.picker.enable")}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					backLabel={t("app.back")}
					onCancel={() => setRequest(null)}
					onConfirm={() => {
						setRequest(null);
						setOnline(true);
						request();
					}}
				/>
			)}
		</>
	);
	return { online, button, ask, disable };
}

type Projection = ReturnType<typeof mapProjection>;
function AmapImage({ camera, projection, retry }: { camera: Camera; projection: Projection; retry: () => void }) {
	const { t } = useTranslation();
	const api = useApi();
	const [image, setImage] = useState<RecordMapResult>();
	const [status, setStatus] = useState<"loading" | "failed" | "ready">("loading");

	const { width, height } = projection;
	const {
		center: { lat, lng },
		zoom,
	} = camera;
	useEffect(() => {
		const abort = new AbortController();
		setStatus("loading");
		const id = window.setTimeout(async () => {
			try {
				const result = await api.recordMap({ center: { lat, lng }, zoom, width, height }, abort.signal);
				if (abort.signal.aborted) return;
				if (!/^data:image\/(png|jpeg);base64,/.test(result.image)) throw new Error();
				setImage(result);
				setStatus("ready");
			} catch {
				if (!abort.signal.aborted) {
					setImage(undefined);
					setStatus("failed");
				}
			}
		}, 300);
		return () => {
			clearTimeout(id);
			abort.abort();
		};
	}, [api, width, height, lat, lng, zoom]);
	const ratio = 2 ** (projection.level - (image?.zoom ?? projection.level));
	// Keep the previous bitmap geographically anchored until the new one arrives.
	const oldCenter = image ? projection.projectGcj(image.centerGcj02) : undefined;
	return (
		<>
			{image && oldCenter && (
				<img
					className="record-map-image"
					src={image.image}
					alt=""
					draggable={false}
					onError={() => {
						setImage(undefined);
						setStatus("failed");
					}}
					style={{ left: oldCenter.x, top: oldCenter.y, width: image.width * ratio, height: image.height * ratio }}
				/>
			)}
			{status === "loading" && (
				<span className="record-map-loading">
					<Spinner />
				</span>
			)}
			{status === "failed" && (
				<button type="button" className="record-map-error" onClick={retry}>
					{t("recall.picker.mapError")} · {t("app.retry")}
				</button>
			)}
		</>
	);
}

type Contact = { id: number; x: number; y: number };
type Gesture = {
	start: Contact;
	first: Contact;
	second?: Contact;
	projection: Projection;
	dragging?: boolean;
	distance?: number;
	level?: number;
};
const clampZoom = (level: number) => Math.min(17, Math.max(3, level));
const distance = (a: Contact, b: Contact) => Math.hypot(a.x - b.x, a.y - b.y);

export function RecordMap({
	camera,
	onChange,
	access,
	options,
	pins,
	renderPins,
	onReady,
	selected,
	currentLocation,
	deferMap,
}: {
	camera: Camera;
	onChange: (camera: Camera, picked: boolean) => void;
	access: ReturnType<typeof useMapAccess>;
	options?: ReactNode;
	pins?: Place[];
	renderPins?: (pins: Projection["pins"]) => ReactNode;
	onReady?: (atlas: Atlas) => void;
	selected?: boolean;
	currentLocation?: Point | undefined;
	deferMap?: boolean;
}) {
	const { t } = useTranslation();
	const [attempt, retry] = useState(0);
	const [{ width, height }, resize] = useState({ width: 380, height: 300 });
	const online = access.online && !deferMap;
	const view = useRef<HTMLDivElement>(null);
	const gesture = useRef<Gesture | null>(null);
	const [preview, setPreview] = useState<Camera>();
	const display = preview ?? camera;
	const projection = useMemo(
		() => mapProjection(display, width, height, online, pins),
		[display, width, height, online, pins],
	);
	const gps = currentLocation && projection.locate(currentLocation.lng, currentLocation.lat);
	function cancel() {
		gesture.current = null;
		setPreview(undefined);
	}
	function zoom(step: number) {
		cancel();
		const level = clampZoom(camera.zoom + step);
		if (level !== camera.zoom) onChange({ ...camera, zoom: level }, false);
	}
	const trackpad = useEffectEvent(zoom);
	useEffect(() => {
		const pane = view.current;
		if (!pane) return;
		let last = 0;
		let ticks = 0;
		function wheel(e: WheelEvent) {
			if (!e.ctrlKey) return;
			e.preventDefault();
			if (e.timeStamp - last > 210) ticks = 0;
			last = e.timeStamp;
			ticks += e.deltaY;
			if (Math.abs(ticks) >= 28) {
				trackpad(ticks < 0 ? 1 : -1);
				ticks = 0;
			}
		}
		pane.addEventListener("wheel", wheel, { passive: false });
		return () => pane.removeEventListener("wheel", wheel);
	}, []);
	useLayoutEffect(() => {
		if (!view.current || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(([entry]) => {
			if (!entry || entry.contentRect.width < 1) return;
			const bound = (n: number) => Math.min(1024, Math.max(128, Math.round(n)));
			resize({ width: bound(entry.contentRect.width), height: bound(entry.contentRect.height) });
		});
		observer.observe(view.current);
		return () => observer.disconnect();
	}, []);

	// While a static map is loading, its old image may cover only part of the viewport.
	function canPick(x: number, y: number) {
		const pane = view.current;
		if (renderPins || pane?.parentElement?.querySelector(".recall-map-canvas")) return true;
		const image = pane?.parentElement?.querySelector(".record-map-image");
		if (!pane || !image) return false;
		const map = image.getBoundingClientRect();
		const frame = pane.getBoundingClientRect();
		return (
			!frame.width ||
			(x + frame.left >= map.left &&
				x + frame.left <= map.right &&
				y + frame.top >= map.top &&
				y + frame.top <= map.bottom)
		);
	}
	function move(dx: number, dy: number) {
		if (canPick(width / 2 + dx, height / 2 + dy)) onChange({ ...camera, center: projection.offset(dx, dy) }, true);
	}
	function down(e: PointerEvent) {
		if (e.button !== 0) return;
		e.currentTarget.setPointerCapture?.(e.pointerId);
		const point = { id: e.pointerId, x: e.clientX, y: e.clientY };
		const active = gesture.current;
		if (!active) {
			gesture.current = { start: { ...point }, first: point, projection };
		} else if (!active.second && active.first.id !== point.id) {
			// Pinching changes only scale. Discard any early one-finger drift.
			active.second = point;
			active.distance = Math.max(1, distance(active.first, point));
			setPreview(undefined);
		}
	}
	function drag(e: PointerEvent) {
		const active = gesture.current;
		if (!active) return;
		const pointer =
			active.first.id === e.pointerId ? active.first : active.second?.id === e.pointerId ? active.second : null;
		if (!pointer) return;
		pointer.x = e.clientX;
		pointer.y = e.clientY;
		if (active.second && active.distance) {
			const ratio = distance(active.first, active.second) / active.distance;
			active.level = clampZoom(camera.zoom + Math.log2(Math.max(0.01, ratio)));
			setPreview({ ...camera, zoom: active.level });
		} else if (distance(active.start, pointer) > 4 || active.dragging) {
			active.dragging = true;
			setPreview({
				...camera,
				center: active.projection.offset(active.start.x - pointer.x, active.start.y - pointer.y),
			});
		}
	}
	function up(e: PointerEvent) {
		const active = gesture.current;
		if (!active || (active.first.id !== e.pointerId && active.second?.id !== e.pointerId)) return;
		cancel();
		if (active.second) {
			zoom(Math.round(active.level ?? camera.zoom) - camera.zoom);
			return;
		}
		const dx = active.start.x - e.clientX,
			dy = active.start.y - e.clientY;
		if (Math.hypot(dx, dy) > 4 || active.dragging) {
			if (canPick(width / 2, height / 2)) onChange({ ...camera, center: active.projection.offset(dx, dy) }, true);
		} else if (!renderPins) {
			const box = e.currentTarget.getBoundingClientRect();
			move(e.clientX - box.left - width / 2, e.clientY - box.top - height / 2);
		}
	}
	return (
		<section className="recall-atlas record-map" aria-label={t("recall.localMap")}>
			{!online && import.meta.env.VITE_YONDER_LOCAL_ATLAS === "1" && (
				<LocalAtlas projection={projection} view={view} onReady={onReady} />
			)}
			{online && <AmapImage key={attempt} camera={camera} projection={projection} retry={() => retry(attempt + 1)} />}
			{!renderPins && (
				<div className="record-map-empty">{t(deferMap ? "recall.picker.selectResult" : "recall.picker.empty")}</div>
			)}
			<div className="record-map-plane" ref={view}>
				<button
					className="record-map-hit"
					type="button"
					aria-label={t(renderPins ? "recall.localMap" : "recall.picker.pan")}
					onKeyDown={(event) => {
						const step = { ArrowRight: [30, 0], ArrowLeft: [-30, 0], ArrowUp: [0, -30], ArrowDown: [0, 30] }[event.key];
						if (!step) return;
						event.preventDefault();
						move(step[0] ?? 0, step[1] ?? 0);
					}}
					onPointerDown={down}
					onPointerMove={drag}
					onPointerUp={up}
					onPointerCancel={cancel}
					onLostPointerCapture={cancel}
					onClick={(event) => {
						if (event.detail === 0 && !renderPins) move(0, 0);
					}}
				/>
				{renderPins?.(projection.pins)}
				{gps && <span className="record-map-current" aria-hidden style={{ left: gps.x, top: gps.y }} />}
				{!renderPins && (
					<span
						className="record-map-center"
						data-moving={(!!preview && display.zoom === camera.zoom) || undefined}
						data-selected={selected || undefined}
						aria-hidden
					/>
				)}
			</div>
			{access.button}
			<div className="recall-map-tools">
				<IconButton aria-label={t("recall.zoomIn")} disabled={camera.zoom >= 17} onClick={() => zoom(1)}>
					<Plus />
				</IconButton>
				<IconButton aria-label={t("recall.zoomOut")} disabled={camera.zoom <= 3} onClick={() => zoom(-1)}>
					<Minus />
				</IconButton>
				{options}
			</div>
		</section>
	);
}
