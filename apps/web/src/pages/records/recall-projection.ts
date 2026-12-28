import { PlaceClusters } from "@yonder/protocol";
import type { PersonalRecord } from "./records-api.ts";

function validPoint(position: PersonalRecord["location"]) {
	return position &&
		Number.isFinite(position.lat) &&
		Number.isFinite(position.lng) &&
		Math.abs(position.lat) <= 90 &&
		Math.abs(position.lng) <= 180
		? position
		: undefined;
}

/** Only a single user-selected place leaves this page. Never put a title, owner, or record ID in a map link. */
export function mapLink(record: PersonalRecord) {
	const point = validPoint(record.location);
	if (point) {
		const position = `${point.lat},${point.lng}`;
		return `https://maps.apple.com/?ll=${position}&q=${position}`;
	}
	const name = record.place?.trim();
	if (name) return `https://maps.apple.com/?q=${encodeURIComponent(name)}`;
}

export type Place = {
	key: string;
	label: string;
	rows: PersonalRecord[];
	point?: NonNullable<PersonalRecord["location"]>;
};

/** Group nearby fixes around the first recorded point, with the same 50 m
 * anchor radius used by other connectors. Never geocode a name. */
export function places(records: PersonalRecord[]) {
	const clusters = new PlaceClusters();
	const groups = new Map<string, Place>();
	for (const r of records) {
		const point = validPoint(r.location);
		const label = r.place?.trim() ?? "";
		if (!point && !label) continue;
		const key = point ? `point:${clusters.add(point.lat, point.lng)}` : `name:${label}`;
		const group = groups.get(key);
		if (group) {
			group.rows.push(r);
			// Do not attribute a neighbouring photo to a named place.
			if (group.label !== label) group.label = "";
		} else groups.set(key, { key: r.id, label, rows: [r], ...(point && { point }) });
	}
	return [...groups.values()];
}
type Pin = { x: number; y: number; places: Place[] };

// Adapted from the local atlas. Project the smallest occupied longitude arc,
// preserving relative positions at the date line without requesting map tiles.
export function project(places: Place[], width: number, height: number, zoom: number) {
	const points = places.flatMap((p) => (p.point ? [{ place: p, ...p.point }] : []));
	const sorted = points.map((p) => p.lng).sort((a, b) => a - b);
	let start = sorted[0] ?? 0;
	let gap = start + 360 - (sorted.at(-1) ?? 0);
	sorted.forEach((lng, i) => {
		const diff = lng - (sorted[i - 1] ?? lng);
		if (diff > gap) {
			start = lng;
			gap = diff;
		}
	});
	let north = -90,
		south = 90;
	for (const p of points) {
		north = Math.max(north, p.lat);
		south = Math.min(south, p.lat);
	}
	const mid = (north + south) / 2;
	const parallel = Math.cos((mid * Math.PI) / 180);
	const span = 360 - gap;
	const scale =
		Math.max(
			0.01,
			Math.min((width - 144) / Math.max(0.005, span * parallel), (height - 120) / Math.max(0.005, north - south)),
		) * zoom;
	const center = start + span / 2;
	const locate = (lng: number, lat: number) => ({
		x: (width * zoom) / 2 + (((lng - center + 540) % 360) - 180) * parallel * scale,
		y: (height * zoom) / 2 + (mid - lat) * scale,
	});
	return {
		pins: clusterPins(places, locate),
		scale,
		locate,
		width,
		height,
		zoom,
		center: { lat: mid, lng: ((center + 540) % 360) - 180 },
	};
}

export function clusterPins(places: Place[], locate: (lng: number, lat: number) => { x: number; y: number }) {
	const pins: Pin[] = [];
	for (const place of places) {
		if (!place.point) continue;
		const { x, y } = locate(place.point.lng, place.point.lat);
		const near = pins.find((pin) => Math.hypot(pin.x - x, pin.y - y) < 78);
		if (near) near.places.push(place);
		else pins.push({ x, y, places: [place] });
	}
	return pins;
}
