import { IconButton } from "@yonder/ui-components";
import { ArrowUp, LocateFixed, MapPin, Minus, Plus, X } from "lucide-react";
import { useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { OpenRecord } from "./recall-model.ts";
import { places, project } from "./recall-projection.ts";
import { FoldedRows } from "./recall-rows.tsx";
import { usePinch } from "./recall-timeline.tsx";
import type { PersonalRecord } from "./records-api.ts";
import "./recall-map.css";

export function RecallMap({
	records,
	onOpen,
	initialPlace,
}: {
	records: PersonalRecord[];
	onOpen: OpenRecord;
	initialPlace?: string;
}) {
	const { t } = useTranslation();
	const groups = useMemo(() => places(records), [records]);
	const [selected, setSelected] = useState(() => groups.filter((g) => g.label === initialPlace).map((g) => g.key));
	const [zoom, setZoom] = useState(1);
	const view = usePinch((closer) => setZoom((z) => Math.max(1, Math.min(32, closer ? z * 2 : z / 2))));
	const [{ width, height }, resize] = useState({ width: 380, height: 300 });
	const { pins, scale } = useMemo(() => project(groups, width, height, zoom), [groups, width, height, zoom]);
	const picked = groups.filter((g) => selected.includes(g.key));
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
	return (
		<div className="recall-map">
			{located && (
				<section aria-label={t("recall.localMap")} className="recall-atlas">
					<div ref={view} className="recall-pan">
						<div className="recall-grid" style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}>
							{pins.map(({ x, y, places }) => {
								const first = places[0];
								if (!first) return null;
								const count = places.reduce((n, p) => n + p.rows.length, 0);
								const label = places.map((p) => p.label).join(" · ");
								return (
									<button
										className="recall-pin"
										key={first.key}
										type="button"
										style={{ left: x, top: y }}
										title={label}
										aria-label={t("recall.placeRecords", { name: label, count })}
										aria-pressed={places.some((p) => selected.includes(p.key))}
										onClick={() => setSelected(places.map((p) => p.key))}
									>
										{count === 1 ? <MapPin size={18} /> : count}
										{pins.length <= 3 && <span>{first.label}</span>}
									</button>
								);
							})}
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
				<h2>{t("recall.locations")}</h2>
				{picked.length > 0 ? (
					<button type="button" className="recall-action" onClick={() => setSelected([])}>
						{t("recall.showAll")}
						<X size={14} />
					</button>
				) : null}
			</div>
			{(picked.length ? picked : groups).map(({ key, label, rows, point }) => (
				<section className="recall-place" key={key}>
					<button
						type="button"
						onClick={() => setSelected(picked.length === 1 ? [] : [key])}
						aria-expanded={picked.length > 0 || groups.length === 1}
					>
						<MapPin size={16} />
						<span>{label}</span>
						<small>{point ? t("recall.entries", { count: rows.length }) : t("recall.noCoords")}</small>
					</button>
					{(picked.length > 0 || groups.length === 1) && <FoldedRows records={rows} onOpen={onOpen} compact />}
				</section>
			))}
		</div>
	);
}
