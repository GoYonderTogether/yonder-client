import type { PersonalRecord } from "./records-api.ts";

export function placeName(r: PersonalRecord) {
	return r.place?.trim() || (r.location ? `${r.location.lat.toFixed(4)}, ${r.location.lng.toFixed(4)}` : "");
}

export function places(records: PersonalRecord[]) {
	const groups = new Map<
		string,
		{ label: string; rows: PersonalRecord[]; point?: NonNullable<PersonalRecord["location"]> }
	>();
	for (const r of records) {
		const label = placeName(r);
		const pos = r.location;
		const point = pos && Math.abs(pos.lat) <= 90 && Math.abs(pos.lng) <= 180 ? pos : null;
		if (!point && !r.place?.trim()) continue;
		// Never infer a missing coordinate from another visit with the same place name.
		const key = JSON.stringify([label, point?.lat, point?.lng]);
		const group = groups.get(key);
		if (group) group.rows.push(r);
		else groups.set(key, { label, rows: [r], ...(point && { point }) });
	}
	return [...groups].map(([key, g]) => ({ key, ...g }));
}

type Place = ReturnType<typeof places>[number];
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
			Math.min((width - 124) / Math.max(0.005, span * parallel), (height - 112) / Math.max(0.005, north - south)),
		) * zoom;
	const pins: Pin[] = [];
	for (const p of points) {
		const x = (width * zoom) / 2 + ((p.lng < start ? p.lng + 360 : p.lng) - start - span / 2) * parallel * scale;
		const y = (height * zoom) / 2 + (mid - p.lat) * scale;
		const near = pins.find((pin) => Math.hypot(pin.x - x, pin.y - y) < 44);
		if (near) near.places.push(p.place);
		else pins.push({ x, y, places: [p.place] });
	}
	return { pins, scale };
}
