import { IconButton } from "@yonder/ui-components";
import { ArrowUp, ArrowUpRight, LocateFixed, MapPin, Minus, Plus, X } from "lucide-react";
import { useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { MemoryThumb } from "../memory/memory-media.tsx";
import { LocalAtlas } from "./recall-atlas.tsx";
import { RecallGallery, recordPhotos } from "./recall-gallery.tsx";
import type { OpenRecord } from "./recall-model.ts";
import { mapLink, places, project } from "./recall-projection.ts";
import { FoldedRows } from "./recall-rows.tsx";
import { usePinch } from "./recall-timeline.tsx";
import { RecordMap, useMapAccess } from "./record-map.tsx";
import { type Camera, fitZoom } from "./record-map-projection.ts";
import type { PersonalRecord } from "./records-api.ts";
import "./recall-map.css";

export function MapAction({ record, latest }: { record: PersonalRecord; latest?: boolean }) {
	const { t } = useTranslation();
	const href = mapLink(record);
	if (!href) return null;
	return (
		<a className="recall-action" href={href} target="_blank" rel="noreferrer noopener">
			{t(latest ? "recall.appleShot" : record.location ? "recall.appleMaps" : "recall.appleFind")}
			<ArrowUpRight size={14} aria-hidden />
		</a>
	);
}

function photoOf(row: PersonalRecord) {
	return recordPhotos(row)[0];
}

export function RecallMap({
	records,
	onOpen,
	initialId,
}: {
	records: PersonalRecord[];
	onOpen: OpenRecord;
	initialId?: string;
}) {
	const { t } = useTranslation();
	const [onlineCamera, setOnlineCamera] = useState<Camera>();
	const groups = useMemo(() => places(records), [records]);
	const [selected, setSelected] = useState(() =>
		groups.filter((g) => g.rows.some((r) => r.id === initialId)).map((g) => g.key),
	);
	const [zoom, setZoom] = useState(1);
	const view = usePinch((closer) => setZoom((z) => Math.max(1, Math.min(32, closer ? z * 2 : z / 2))));
	const [{ width, height }, resize] = useState({ width: 380, height: 300 });
	const projection = useMemo(() => project(groups, width, height, zoom), [groups, width, height, zoom]);
	const { pins, scale } = projection;
	const picked = groups.filter((g) => selected.includes(g.key));
	const visible = picked.length ? picked : groups;
	const visibleIds = new Set(visible.flatMap((g) => g.rows.map((r) => r.id)));
	const photos = records.filter((r) => visibleIds.has(r.id) && photoOf(r));
	const others = visible
		.map((g) => ({ ...g, rows: g.rows.filter((r) => !photoOf(r)) }))
		.filter((g) => g.rows.length > 0);
	const anchor = picked.length || visible.length === 1 ? photos[0] : undefined;
	const chosen = pins.find((p) => p.places.some((g) => selected.includes(g.key)));
	const x = chosen?.x ?? (width * zoom) / 2;
	const y = chosen?.y ?? (height * zoom) / 2;
	const located = pins.length > 0;
	useLayoutEffect(() => {
		const el = view.current;
		if (!located || !el || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(([box]) => {
			if (box && box.contentRect.width > 0) resize({ width: box.contentRect.width, height: box.contentRect.height });
		});
		observer.observe(el);
		return () => observer.disconnect();
	}, [view, located]);
	useLayoutEffect(() => {
		view.current?.scrollTo?.(x - width / 2, y - height / 2);
	}, [x, y, view, width, height]);
	const km = (111.2 * 64) / scale;
	const distance =
		km < 1 ? `${Math.round(km * 1000)} m` : `${km.toLocaleString(undefined, { maximumSignificantDigits: 2 })} km`;
	const renderPins = (pins: typeof projection.pins) =>
		pins.map(({ x, y, places }) => {
			const first = places[0];
			if (!first) return null;
			const rows = places.flatMap((g) => g.rows);
			const images = rows.flatMap(recordPhotos);
			const cover = images[0];
			const count = cover ? images.length : rows.length;
			const label = places.length === 1 ? first.label : "";
			return (
				<button
					className="recall-pin"
					key={first.key}
					type="button"
					style={{ left: x, top: y }}
					data-cover={!!cover || undefined}
					title={label || undefined}
					aria-label={[label, t(cover ? "recall.photoCount" : "recall.entries", { count })].filter(Boolean).join(" · ")}
					aria-pressed={places.some((p) => selected.includes(p.key))}
					onClick={() => {
						const active = places.length === selected.length && places.every((g) => selected.includes(g.key));
						setSelected(active ? [] : places.map((g) => g.key));
					}}
				>
					{cover ? (
						<>
							<MemoryThumb media={{ attachment: cover, durationMs: null }} persistent={false} />
							<b>{count}</b>
						</>
					) : count === 1 ? (
						<MapPin size={18} />
					) : (
						count
					)}
					{label && pins.length <= 3 && <small>{label}</small>}
				</button>
			);
		});
	const fit = { center: projection.center, zoom: fitZoom(projection.scale / zoom, projection.center.lat) };
	const access = useMapAccess(false, () => {
		// Request only the visible viewport. A selected photo may be far from its center.
		const dx = (view.current?.scrollLeft ?? 0) - (width * (zoom - 1)) / 2;
		const dy = (view.current?.scrollTop ?? 0) - (height * (zoom - 1)) / 2;
		const origin = projection.center;
		const parallel = Math.max(0.01, Math.cos((origin.lat * Math.PI) / 180));
		setOnlineCamera({
			center: {
				lat: Math.max(-85, Math.min(85, origin.lat - dy / scale)),
				lng: ((origin.lng + dx / (scale * parallel) + 540) % 360) - 180,
			},
			zoom: fitZoom(scale, origin.lat),
		});
	});
	return (
		<div className="recall-map">
			{located && access.online && (
				<RecordMap
					access={access}
					camera={onlineCamera ?? fit}
					onChange={setOnlineCamera}
					pins={groups}
					renderPins={renderPins}
					options={
						<IconButton
							aria-label={t("recall.fit")}
							onClick={() => {
								setOnlineCamera(fit);
								setSelected([]);
							}}
						>
							<LocateFixed />
						</IconButton>
					}
				/>
			)}
			{located && (
				<section aria-label={t("recall.localMap")} hidden={access.online} className="recall-atlas">
					{!access.online && access.button}
					{import.meta.env.VITE_YONDER_LOCAL_ATLAS === "1" && <LocalAtlas projection={projection} view={view} />}
					<div ref={view} className="recall-pan">
						<div className="recall-grid" style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}>
							{renderPins(pins)}
						</div>
					</div>
					<div className="recall-compass">
						<ArrowUp size={15} />
						{t("recall.north")}
					</div>
					<span className="recall-distance">≈ {distance}</span>
					<div className="recall-map-tools">
						<IconButton aria-label={t("recall.zoomIn")} disabled={zoom >= 32} onClick={() => setZoom(zoom * 2)}>
							<Plus />
						</IconButton>
						<IconButton aria-label={t("recall.zoomOut")} disabled={zoom <= 1} onClick={() => setZoom(zoom / 2)}>
							<Minus />
						</IconButton>
						<IconButton
							aria-label={t("recall.fit")}
							onClick={() => {
								setZoom(1);
								setSelected([]);
							}}
						>
							<LocateFixed />
						</IconButton>
					</div>
				</section>
			)}
			<div className="recall-heading">
				<h2>{photos.length ? t("recall.photoPlaces") : t("recall.locations")}</h2>
				{photos.length > 0 && (
					<small>
						{t("recall.photoCount", {
							count: photos.reduce((n, r) => n + recordPhotos(r).length, 0),
						})}
					</small>
				)}
				{picked.length > 0 ? (
					<button type="button" className="recall-action" onClick={() => setSelected([])}>
						{t("recall.showAll")}
						<X size={14} />
					</button>
				) : null}
			</div>
			{photos.length > 0 && (
				<>
					{anchor && <MapAction record={anchor} latest={photos.some((r) => mapLink(r) !== mapLink(anchor))} />}
					<RecallGallery records={photos} onOpen={onOpen} groupBy="day" />
				</>
			)}
			{others.map(({ key, label, rows, point }) => (
				<section className="recall-place" key={key}>
					<button
						type="button"
						onClick={() => setSelected(picked.length === 1 ? [] : [key])}
						aria-expanded={picked.length > 0 || groups.length === 1}
					>
						<MapPin size={16} />
						<span>{label || t("recall.kind.place")}</span>
						<small>{point ? t("recall.entries", { count: rows.length }) : t("recall.noCoords")}</small>
					</button>
					{(picked.length > 0 || groups.length === 1) && (
						<>
							{rows[0] && <MapAction record={rows[0]} />}
							<FoldedRows records={rows} onOpen={onOpen} compact />
						</>
					)}
				</section>
			))}
		</div>
	);
}
