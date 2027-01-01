import type { RecordPlaceSearchResult } from "@yonder/protocol";
import { IconButton, SearchInput, Spinner } from "@yonder/ui-components";
import { useApi } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Check, Crosshair, MapPin, Pencil } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isMacDesktopShell } from "../../lib/platform.ts";
import { usePreviewHistory } from "../../preview/use-preview-history.ts";
import type { Atlas } from "./recall-atlas.tsx";
import { locateMac, locationError } from "./record-location.ts";
import { RecordMap } from "./record-map.tsx";
import type { Camera, Point } from "./record-map-projection.ts";
import "./record-place-picker.css";

type Hit = RecordPlaceSearchResult["places"][number];
type Choice = { name: string; location?: Point | undefined };
function overview(atlas?: Atlas): Camera {
	if (!atlas) return { center: { lat: 35, lng: 105 }, zoom: 3 };
	const lat = (atlas.south + atlas.north) / 2;
	const pxPerDegree = Math.max(
		Math.min(window.innerWidth, 880) / (atlas.east - atlas.west),
		(window.innerHeight * 0.55 * Math.cos((lat * Math.PI) / 180)) / (atlas.north - atlas.south),
	);
	return {
		center: { lat, lng: (atlas.west + atlas.east) / 2 },
		zoom: Math.min(17, Math.max(3, Math.ceil(Math.log2((pxPerDegree * 360) / 256)))),
	};
}
function distance(a: Point, b: Point) {
	const rad = Math.PI / 180;
	const h =
		Math.sin(((a.lat - b.lat) * rad) / 2) ** 2 +
		Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((a.lng - b.lng) * rad) / 2) ** 2;
	return Math.round(12742000 * Math.asin(Math.min(1, Math.sqrt(h))));
}
function localPlaces(atlas: Atlas | undefined, keyword: string, origin: Point): Hit[] {
	return (atlas?.labels ?? [])
		.filter((l) => l.name.toLocaleLowerCase().includes(keyword.toLocaleLowerCase()))
		.map(({ name, lat, lng }) => ({ name, location: { lat, lng } }))
		.sort((a, b) => distance(origin, a.location) - distance(origin, b.location))
		.slice(0, 12);
}
function same(a: Choice | undefined, b: Choice | undefined) {
	return !!a && !!b && a.name === b.name && a.location?.lat === b.location?.lat && a.location?.lng === b.location?.lng;
}

function useNearby(center: Point | undefined, atlas: Atlas | undefined, online: boolean) {
	const api = useApi();
	const [result, setResult] = useState<{ origin: Point; rows: Hit[]; failed?: boolean }>();
	useEffect(() => {
		if (!center || !online) {
			setResult(undefined);
			return;
		}
		const controller = new AbortController();
		const id = window.setTimeout(async () => {
			try {
				const { places } = await api.searchRecordPlaces({ keyword: "", center }, controller.signal);
				if (!controller.signal.aborted) setResult({ origin: center, rows: places });
			} catch {
				if (!controller.signal.aborted) setResult({ origin: center, rows: [], failed: true });
			}
		}, 350);
		return () => {
			clearTimeout(id);
			controller.abort();
		};
	}, [api, center, online]);
	const local = useMemo(() => (atlas ? localPlaces(atlas, "", center ?? overview(atlas).center) : []), [atlas, center]);
	const pending = !!(center && online && result?.origin !== center);
	return {
		pending,
		rows: pending ? [] : online && result && !result.failed ? result.rows : local,
		failed: !!(online && result?.failed && !pending),
	};
}

export function RecordPlacePicker({
	place,
	location,
	onChange,
	onClose,
}: {
	place: string;
	location?: Point | undefined;
	onChange: (name: string, point?: Point) => void;
	onClose: () => void;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const api = useApi();
	const online = import.meta.env.VITE_YONDER_LOCAL_ATLAS !== "1";
	const [atlas, setAtlas] = useState<Atlas>();
	const [view, setView] = useState<Camera | undefined>(() => (location ? { center: location, zoom: 16 } : undefined));
	const [current, setCurrent] = useState<Point>();
	// Only a user gesture or an existing record establishes an anchor. The initial viewport is not a visit.
	const [anchor, setAnchor] = useState(location);
	const [choice, setChoice] = useState<Choice | undefined>(() =>
		place || location ? { name: place, location } : undefined,
	);
	const [custom, setCustom] = useState(false);
	const [keyword, setKeyword] = useState("");
	const [editing, setEditing] = useState(false);
	const [results, setResults] = useState<Hit[]>();
	const [error, setError] = useState("");
	const [locating, setLocating] = useState(false);
	const [searching, setSearching] = useState(false);
	const [expanded, setExpanded] = useState(false);
	const fix = useRef(0);
	const search = useRef<AbortController | null>(null);
	const drag = useRef<number | null>(null);
	const list = useRef<HTMLDivElement>(null);
	const nearby = useNearby(editing || results ? undefined : anchor, atlas, online);
	const first = nearby.rows[0];
	// Never silently associate a distant landmark with a dropped pin.
	const suggested = anchor && first && distance(first.location, anchor) <= 100 ? first : undefined;
	const exact = anchor ? { name: "", location: anchor } : undefined;
	const checked = choice ?? suggested ?? exact;
	// A suggestion can supply a label, never move the pin. Only tapping a row adopts its coordinates.
	const selected = !choice && suggested ? { name: suggested.name, location: anchor } : checked;
	const rows = results ?? nearby.rows;
	const showSelected = selected && !custom && !editing && !rows.some((r) => same(r, checked));
	const query = keyword.trim();
	function exitSearch() {
		if (results && choice?.location) setAnchor(choice.location);
		search.current?.abort();
		setSearching(false);
		setKeyword("");
		setResults(undefined);
		setEditing(false);
		setError("");
		list.current?.scrollTo?.(0, 0);
	}
	// Search lives inside the picker. Popping a separate search entry would notify the
	// underlying composer that its own guard had been consumed and dismiss the draft.
	const guard = useRef<string>("");
	usePreviewHistory(() => {
		if (!editing) return onClose();
		history.pushState({ ...history.state, attachmentPreview: guard.current }, "");
		exitSearch();
	});
	useLayoutEffect(() => {
		guard.current = history.state?.attachmentPreview;
	}, []);
	useEffect(
		() => () => {
			search.current?.abort();
			fix.current++;
		},
		[],
	);
	// Opening the picker never prompts for device location. A slow permission
	// check or fix must not replace a manual selection or an existing draft.
	const locateOnOpen = useEffectEvent(() => locate(true));
	useEffect(() => {
		if (location || place) return;
		if (isMacDesktopShell()) return locateOnOpen();
		if (!navigator.permissions?.query) return;
		const token = fix.current;
		void navigator.permissions.query({ name: "geolocation" }).then(
			({ state }) => {
				if (state === "granted" && token === fix.current) locateOnOpen();
			},
			() => {}, // Some webviews do not support querying geolocation.
		);
	}, [location, place]);
	function reset() {
		fix.current++;
		setLocating(false);
		setExpanded(false);
		setCustom(false);
		exitSearch();
	}
	function drop(camera: Camera) {
		reset();
		setAnchor(camera.center);
		setView(camera);
		setChoice(undefined);
	}
	function locate(automatic = false) {
		reset();
		const token = ++fix.current;
		const active = () => token === fix.current;
		const success = ({ latitude, longitude }: Pick<GeolocationCoordinates, "latitude" | "longitude">) => {
			if (!active()) return;
			const point = { lat: latitude, lng: longitude };
			setCurrent(point);
			drop({ center: point, zoom: 16 });
		};
		const failed = (reason?: unknown) => {
			if (!active()) return;
			setLocating(false);
			if (!automatic) setError(t(locationError(reason)));
		};
		setLocating(true);
		if (isMacDesktopShell()) {
			void locateMac(automatic, active).then((coords) => {
				if (coords) success(coords);
			}, failed);
			return;
		}
		if (!navigator.geolocation) return failed();
		navigator.geolocation.getCurrentPosition(
			({ coords }) => success(coords),
			(error) => failed(error.code),
			{
				timeout: 10000,
			},
		);
	}
	function select(row: Hit) {
		fix.current++;
		setLocating(false);
		setError("");
		setCustom(false);
		setChoice(row);
		setEditing(false);
		setExpanded(false);
		setView({ center: row.location, zoom: 16 });
	}
	async function lookup(q: string) {
		search.current?.abort();
		const request = new AbortController();
		search.current = request;
		setSearching(true);
		setError("");
		setResults(undefined);
		try {
			// A plain search never adds the coordinates of an existing private record.
			const center = anchor && anchor !== location ? anchor : undefined;
			const result = await api.searchRecordPlaces({ keyword: q, ...(center && { center }) }, request.signal);
			if (!request.signal.aborted) setResults(result.places);
		} catch {
			if (!request.signal.aborted) setError(t("recall.picker.searchError"));
		} finally {
			if (!request.signal.aborted) setSearching(false);
		}
	}
	function submit() {
		if (!query) return;
		if (!online) {
			const local = localPlaces(atlas, query, view?.center ?? overview(atlas).center);
			setResults(local);
			setError("");
			return;
		}
		void lookup(query);
	}
	function renderRow(row: Hit, pin = false) {
		const origin = results ? (current ?? anchor) : (anchor ?? current);
		const m = origin ? distance(origin, row.location) : undefined;
		const detail = [m === undefined || pin ? "" : m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`, row.address]
			.filter(Boolean)
			.join(" · ");
		const active = same(row, checked);
		const at = query ? row.name.toLocaleLowerCase().indexOf(query.toLocaleLowerCase()) : -1;
		return (
			<button
				type="button"
				key={JSON.stringify([row.name, row.location.lat, row.location.lng])}
				className="record-place-row"
				aria-pressed={active}
				onClick={() => select(row)}
			>
				<MapPin size={ICON_SIZE.md} aria-hidden />
				<span>
					{pin ? (
						t("recall.picker.pin")
					) : at < 0 ? (
						row.name
					) : (
						<>
							{row.name.slice(0, at)}
							<mark>{row.name.slice(at, at + query.length)}</mark>
							{row.name.slice(at + query.length)}
						</>
					)}
					{detail && <small>{detail}</small>}
				</span>
				{active && <Check size={ICON_SIZE.md} strokeWidth={ICON_STROKE.selected} aria-hidden />}
			</button>
		);
	}
	const changed = !!(selected?.location || selected?.name.trim() || place || location);
	return (
		<Overlay
			open
			mode={mode}
			onClose={editing ? exitSearch : onClose}
			title={t("recall.picker.title")}
			size="wide"
			closeLabel={t("app.cancel")}
			mobileBackLabel={t("app.cancel")}
			headerAction={
				<button
					type="button"
					className="record-save"
					disabled={editing || !changed || locating}
					onClick={() => {
						onChange(selected?.name.trim() ?? "", selected?.location);
						onClose();
					}}
				>
					{t("app.done")}
				</button>
			}
		>
			<div className="record-place-picker" data-expanded={expanded || undefined} data-searching={editing || undefined}>
				<RecordMap
					access={{ online }}
					currentLocation={current}
					camera={view ?? overview(atlas)}
					onReady={setAtlas}
					selected={!!selected?.location}
					onChange={(next, picked) => {
						if (!picked) {
							fix.current++;
							setLocating(false);
							setView(next);
							return;
						}
						if (
							!online &&
							(!atlas ||
								next.center.lat < atlas.south ||
								next.center.lat > atlas.north ||
								next.center.lng < atlas.west ||
								next.center.lng > atlas.east)
						)
							return;
						drop(next);
					}}
					options={
						<IconButton aria-label={t("records.geolocate")} disabled={locating} onClick={() => locate()}>
							{locating ? <Spinner /> : <Crosshair />}
						</IconButton>
					}
				/>
				<section className="record-place-sheet" aria-label={t("recall.picker.title")}>
					{!editing && (
						<button
							className="record-place-grip"
							type="button"
							aria-label={t(expanded ? "recall.picker.collapse" : "recall.picker.expand")}
							aria-expanded={expanded}
							onPointerDown={(e) => {
								drag.current = e.clientY;
								e.currentTarget.setPointerCapture?.(e.pointerId);
							}}
							onPointerCancel={() => {
								drag.current = null;
							}}
							onPointerUp={(e) => {
								if (drag.current === null) return;
								const delta = e.clientY - drag.current;
								drag.current = null;
								setExpanded(Math.abs(delta) < 12 ? !expanded : delta < 0);
							}}
							onClick={(e) => {
								if (e.detail === 0) setExpanded(!expanded);
							}}
						>
							<span />
						</button>
					)}
					<form
						className="record-place-search"
						onSubmit={(e) => {
							e.preventDefault();
							e.currentTarget.querySelector("input")?.blur();
							submit();
						}}
					>
						<SearchInput
							placeholder={t("recall.picker.search")}
							maxLength={80}
							value={keyword}
							enterKeyHint="search"
							onFocus={() => {
								fix.current++;
								setLocating(false);
								setEditing(true);
								setError("");
							}}
							onChange={(e) => {
								search.current?.abort();
								setSearching(false);
								setEditing(true);
								setResults(undefined);
								setKeyword(e.target.value);
								setError("");
								list.current?.scrollTo?.(0, 0);
							}}
						/>
						{editing && query && (
							<button type="submit" disabled={searching}>
								{t("recall.picker.find")}
							</button>
						)}
						{(editing || results) && (
							<button type="button" onClick={exitSearch}>
								{t("recall.picker.cancel")}
							</button>
						)}
					</form>
					<div className="record-place-results" ref={list}>
						{!editing &&
							(custom ? (
								<label className="record-place-name">
									<MapPin size={ICON_SIZE.md} aria-hidden />
									<input
										ref={(el) => {
											el?.focus();
										}}
										placeholder={t("recall.picker.name")}
										aria-label={t("recall.picker.name")}
										value={selected?.name ?? ""}
										onChange={(e) => setChoice({ name: e.target.value, location: selected?.location })}
									/>
								</label>
							) : (
								<button
									className="record-place-custom"
									type="button"
									onClick={() => {
										fix.current++;
										setLocating(false);
										setChoice(selected ?? { name: "" });
										setCustom(true);
									}}
								>
									<Pencil size={ICON_SIZE.sm} aria-hidden />
									{t("recall.picker.custom")}
								</button>
							))}
						{error && <p role="alert">{error}</p>}
						{(searching || nearby.pending) && (
							<div className="record-place-busy">
								<Spinner />
							</div>
						)}
						{results?.length === 0 && <p role="status">{t("recall.picker.noResults")}</p>}
						{showSelected && (
							<div className="record-place-row" data-active>
								<Check size={ICON_SIZE.md} strokeWidth={ICON_STROKE.selected} aria-hidden />
								<span>{selected.name || t("recall.picker.pin")}</span>
							</div>
						)}
						{(!editing || results) && rows.map((r) => renderRow(r))}
						{!editing && exact && !same(exact, checked) && !results && renderRow(exact, true)}
						{editing && query && (
							<button
								className="record-place-custom"
								type="button"
								onClick={() => {
									reset();
									setView(undefined);
									setChoice({ name: query });
									setAnchor(undefined);
								}}
							>
								<Pencil size={ICON_SIZE.sm} aria-hidden />
								{t("recall.picker.useName", { name: query })}
							</button>
						)}
						{!editing && (
							<>
								{nearby.failed && <p role="status">{t("recall.picker.nearbyError")}</p>}
								{selected && (
									<button
										className="record-place-clear"
										type="button"
										onClick={() => {
											reset();
											setChoice(undefined);
											setAnchor(undefined);
											setView(undefined);
										}}
									>
										{t("recall.picker.clear")}
									</button>
								)}
							</>
						)}
					</div>
				</section>
			</div>
		</Overlay>
	);
}
