import type { RecordPlaceSearchResult } from "@yonder/protocol";
import { IconButton, Spinner } from "@yonder/ui-components";
import { useApi } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { Crosshair, MapPin, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePreviewHistory } from "../../preview/use-preview-history.ts";
import type { Atlas } from "./recall-atlas.tsx";
import { RecordMap, useMapAccess } from "./record-map.tsx";
import type { Camera, Point } from "./record-map-projection.ts";

function overview(atlas?: Atlas): Camera {
	if (!atlas) return { center: { lat: 35, lng: 105 }, zoom: 4 };
	const lat = (atlas.south + atlas.north) / 2;
	const width = Math.min(window.innerWidth, 880);
	const pxPerDegree = Math.max(
		width / (atlas.east - atlas.west),
		(340 * Math.cos((lat * Math.PI) / 180)) / (atlas.north - atlas.south),
	);
	return {
		center: { lat, lng: (atlas.west + atlas.east) / 2 },
		zoom: Math.min(17, Math.max(3, Math.ceil(Math.log2((pxPerDegree * 360) / 256)))),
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
	const [hold, setHold] = useState(false);
	const access = useMapAccess(true, () => setHold(false));
	const [atlas, setAtlas] = useState<Atlas>();
	const [view, setView] = useState<Camera | undefined>(() => (location ? { center: location, zoom: 16 } : undefined));
	const [point, setPoint] = useState(location);
	const [name, setName] = useState(place);
	const [typed, setTyped] = useState(false);
	const [keyword, setKeyword] = useState("");
	const [results, setResults] = useState<RecordPlaceSearchResult["places"]>();
	const [error, setError] = useState("");
	const [locating, setLocating] = useState(false);
	const [searching, setSearching] = useState(false);
	const fix = useRef(0);
	const search = useRef<AbortController | null>(null);
	usePreviewHistory(onClose);
	useEffect(
		() => () => {
			search.current?.abort();
			fix.current++;
		},
		[],
	);
	useEffect(() => {
		if (!access.online) {
			search.current?.abort();
			setSearching(false);
			setResults(undefined);
		}
	}, [access.online]);
	function choose(position: Point | undefined, suggestion?: string) {
		fix.current++;
		setLocating(false);
		setError("");
		setPoint(position);
		if (position) setHold(false);
		if (suggestion !== undefined) {
			setName(suggestion);
			setTyped(false);
		} else if (!typed && position) setName("");
	}
	function locate() {
		const token = ++fix.current;
		const failed = () => {
			if (token !== fix.current) return;
			setLocating(false);
			setError(t("records.locateFailed"));
		};
		if (!navigator.geolocation) return failed();
		setLocating(true);
		setError("");
		navigator.geolocation.getCurrentPosition(
			({ coords }) => {
				if (token !== fix.current) return;
				const position = { lat: coords.latitude, lng: coords.longitude };
				choose(position);
				setView({ center: position, zoom: 16 });
			},
			failed,
			{ timeout: 10000 },
		);
	}
	async function lookup(q: string) {
		search.current?.abort();
		const request = new AbortController();
		search.current = request;
		setSearching(true);
		setError("");
		setResults(undefined);
		try {
			const result = await api.searchRecordPlaces({ keyword: q }, request.signal);
			if (!request.signal.aborted) setResults(result.places);
		} catch {
			if (!request.signal.aborted) setError(t("recall.picker.searchError"));
		} finally {
			if (!request.signal.aborted) setSearching(false);
		}
	}
	function submit() {
		const q = keyword.trim();
		if (!q) return;
		if (!access.online) {
			const local = atlas?.labels
				.filter((l) => l.name.toLocaleLowerCase().includes(q.toLocaleLowerCase()))
				.slice(0, 10);
			if (local?.length) {
				setResults(local.map(({ name, lat, lng }) => ({ name, location: { lat, lng } })));
				setError("");
				return;
			}
		}
		access.ask(() => {
			if (!access.online) setHold(true);
			void lookup(q);
		});
	}
	const changed = !!(point || name.trim() || place || location);
	return (
		<Overlay
			open
			mode={mode}
			onClose={onClose}
			title={t("recall.picker.title")}
			size="wide"
			closeLabel={t("app.cancel")}
			mobileBackLabel={t("app.cancel")}
			headerAction={
				<button
					type="button"
					className="record-save"
					disabled={!changed || locating}
					onClick={() => {
						onChange(name.trim(), point);
						onClose();
					}}
				>
					{t("app.done")}
				</button>
			}
		>
			<div className="record-place-picker">
				<form
					className="record-place-search"
					onSubmit={(event) => {
						event.preventDefault();
						event.currentTarget.querySelector("input")?.blur();
						submit();
					}}
				>
					<Search size={18} aria-hidden />
					<input
						type="search"
						value={keyword}
						placeholder={t("recall.picker.search")}
						aria-label={t("recall.picker.search")}
						onChange={(e) => {
							search.current?.abort();
							setSearching(false);
							setResults(undefined);
							setKeyword(e.target.value);
							setError("");
						}}
					/>
					<button type="submit" disabled={!keyword.trim() || searching}>
						{searching ? <Spinner /> : t("recall.picker.find")}
					</button>
				</form>
				<div className="record-place-results">
					{error && <p role="alert">{error}</p>}
					{results?.length === 0 && <p role="status">{t("recall.picker.noResults")}</p>}
					{results?.map(({ name, address, location }) => (
						<button
							key={`${name}:${location.lat}:${location.lng}`}
							className="record-place-row"
							type="button"
							onClick={() => {
								choose(location, name);
								setView({ center: location, zoom: 16 });
								setResults(undefined);
								setKeyword("");
							}}
						>
							<MapPin size={17} aria-hidden />
							<span>
								{name}
								{address && <small>{address}</small>}
							</span>
						</button>
					))}
				</div>
				<RecordMap
					access={access}
					deferMap={access.online && hold}
					camera={view ?? overview(atlas)}
					onReady={setAtlas}
					selected={!!point}
					onChange={(next, picked) => {
						if (
							picked &&
							(!access.online || hold) &&
							(!atlas ||
								next.center.lat < atlas.south ||
								next.center.lat > atlas.north ||
								next.center.lng < atlas.west ||
								next.center.lng > atlas.east)
						)
							return;
						setView(next);
						if (picked) choose(next.center);
					}}
					options={
						<IconButton aria-label={t("records.geolocate")} disabled={locating} onClick={locate}>
							{locating ? <Spinner /> : <Crosshair />}
						</IconButton>
					}
				/>
				<div className="record-place-name">
					<MapPin size={21} aria-hidden />
					<div>
						<input
							value={name}
							placeholder={t("recall.picker.name")}
							aria-label={t("recall.picker.name")}
							onChange={(e) => {
								setName(e.target.value);
								setTyped(true);
							}}
						/>
						<small className={point ? undefined : "record-place-hint"}>
							{point ? `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}` : t("recall.picker.pan")}
						</small>
					</div>
				</div>
				{(name || point) && (
					<button
						className="record-place-clear"
						type="button"
						onClick={() => {
							choose(undefined, "");
							setResults(undefined);
							setKeyword("");
						}}
					>
						{t("recall.picker.clear")}
					</button>
				)}
			</div>
		</Overlay>
	);
}
