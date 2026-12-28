type Point = { lat: number; lng: number };

export interface RecordPlaceSearchRequest {
	/** May be empty for a nearby lookup. */
	keyword: string;
	/** One explicitly shared WGS84 point. Omit for an unbounded keyword search. */
	center?: Point;
}

export interface RecordPlaceSearchResult {
	/** Search candidates, not recorded visits. Coordinates use WGS84. */
	places: { name: string; address?: string; location: Point }[];
}

export interface RecordMapRequest {
	/** One WGS84 viewport center. Pins and record details stay on the client. */
	center: Point;
	zoom: number;
	width: number;
	height: number;
}

export interface RecordMapResult {
	/** Raster data URL. No credential or remote resource URL. */
	image: string;
	centerGcj02: Point;
	zoom: number;
	width: number;
	height: number;
}

const rad = Math.PI / 180;
const axis = 6378245;
const eccentricitySquared = 0.006693421622965943;
function wave(value: number, first: number, second: number, a = 1, b = 3) {
	return (2 / 3) * (first * Math.sin((value * Math.PI) / a) + second * Math.sin((value * Math.PI) / b));
}

/** Local approximation for Amap display. The conventional GCJ envelope is
 * coarse near national borders. Never rewrite the original GPS measurement. */
export function wgs84ToGcj02({ lat, lng }: Point): Point {
	if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) return { lat, lng };
	const x = lng - 105;
	const y = lat - 35;
	const common = 0.1 * x * y + wave(6 * x, 20, 20);
	const root = Math.sqrt(Math.abs(x));
	const north = common - 100 + 2 * x + 3 * y + 0.2 * y * y + 0.2 * root + wave(y, 20, 40) + wave(y, 160, 320, 12, 30);
	const east = common + 300 + x + 2 * y + 0.1 * x * x + 0.1 * root + wave(x, 20, 40) + wave(x, 150, 300, 12, 30);
	const angle = lat * rad;
	const factor = 1 - eccentricitySquared * Math.sin(angle) ** 2;
	const prime = axis / Math.sqrt(factor);
	const meridian = (prime * (1 - eccentricitySquared)) / factor;
	return { lat: lat + north / (meridian * rad), lng: lng + east / (prime * Math.cos(angle) * rad) };
}

/** Used only for a newly selected map point. Refine the inverse using the
 * same forward projection as the local marker overlay. */
export function gcj02ToWgs84(point: Point): Point {
	let lat = point.lat;
	let lng = point.lng;
	for (let i = 0; i < 4; i++) {
		const projected = wgs84ToGcj02({ lat, lng });
		lat += point.lat - projected.lat;
		lng += point.lng - projected.lng;
	}
	return { lat, lng };
}
