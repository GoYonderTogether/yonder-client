import type { RecordMapResult } from "@yonder/protocol";
import { IconButton, Spinner } from "@yonder/ui-components";
import { useApi } from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { Layers, Minus, Plus } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type Atlas, LocalAtlas } from "./recall-atlas.tsx";
import type { Place } from "./recall-projection.ts";
import { usePinch } from "./recall-timeline.tsx";
import { type Camera, mapProjection } from "./record-map-projection.ts";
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
	const button = (
		<>
			<button
				type="button"
				className="record-map-layer"
				aria-pressed={online}
				onClick={() => (online ? setOnline(false) : ask(() => onEnable?.()))}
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
	return { online, button, ask };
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
	const ratio = 2 ** (zoom - (image?.zoom ?? zoom));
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

export function RecordMap({
	camera,
	onChange,
	access,
	options,
	pins,
	renderPins,
	onReady,
	selected,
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
	deferMap?: boolean;
}) {
	const { t } = useTranslation();
	const [attempt, retry] = useState(0);
	const [{ width, height }, resize] = useState({ width: 380, height: 300 });
	const online = access.online && !deferMap;
	const projection = useMemo(
		() => mapProjection(camera, width, height, online, pins),
		[camera, width, height, online, pins],
	);
	const start = useRef<{ id: number; x: number; y: number; projection: Projection } | null>(null);
	const zoom = (step: number) => {
		start.current = null;
		onChange({ ...camera, zoom: Math.min(17, Math.max(3, camera.zoom + step)) }, false);
	};
	const view = usePinch((closer) => zoom(closer ? 1 : -1));
	useLayoutEffect(() => {
		if (!view.current || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(([entry]) => {
			if (!entry || entry.contentRect.width < 1) return;
			const bound = (n: number) => Math.min(1024, Math.max(128, Math.round(n)));
			resize({ width: bound(entry.contentRect.width), height: bound(entry.contentRect.height) });
		});
		observer.observe(view.current);
		return () => observer.disconnect();
	}, [view]);

	// A blank grid is not a map: never turn a tap there into a stored location.
	const move = (center: Camera["center"]) => {
		if (!renderPins && !view.current?.parentElement?.querySelector(".recall-map-canvas,.record-map-image")) return;
		onChange({ ...camera, center }, true);
	};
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
						move(projection.offset(step[0] ?? 0, step[1] ?? 0));
					}}
					onPointerDown={(e) => {
						if (e.button !== 0) return;
						if (start.current) {
							start.current = null;
							return;
						}
						e.currentTarget.setPointerCapture?.(e.pointerId);
						start.current = { id: e.pointerId, x: e.clientX, y: e.clientY, projection };
					}}
					onPointerMove={(e) => {
						const s = start.current;
						if (s?.id === e.pointerId && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 4)
							move(s.projection.offset(s.x - e.clientX, s.y - e.clientY));
					}}
					onPointerUp={(e) => {
						const s = start.current;
						if (s?.id !== e.pointerId) return;
						start.current = null;
						if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > 4)
							move(s.projection.offset(s.x - e.clientX, s.y - e.clientY));
						else if (!renderPins) {
							const box = e.currentTarget.getBoundingClientRect();
							move(projection.offset(e.clientX - box.left - width / 2, e.clientY - box.top - height / 2));
						}
					}}
					onPointerCancel={() => {
						start.current = null;
					}}
					onClick={(event) => {
						if (event.detail === 0 && !renderPins) move(camera.center);
					}}
				/>
				{renderPins?.(projection.pins)}
				{!renderPins && <span className="record-map-center" data-selected={selected || undefined} aria-hidden />}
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
