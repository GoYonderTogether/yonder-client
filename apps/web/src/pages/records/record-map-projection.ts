import { gcj02ToWgs84, wgs84ToGcj02 } from "@yonder/protocol";
import { clusterPins, type Place } from "./recall-projection.ts";

export type Point = { lat: number; lng: number };
export type Camera = { center: Point; zoom: number };

const rad = Math.PI / 180;
const wrap = (lng: number) => ((lng + 540) % 360) - 180;
const limit = (val: number, max: number) => Math.min(max, Math.max(-max, val));
const mercator = (lat: number) => Math.asinh(Math.tan(limit(lat, 85.05112878) * rad)) / rad;
const latitude = (y: number) => Math.atan(Math.sinh(limit(y, 180) * rad)) / rad;

/** Our atlas uses WGS84 and linear latitude. Amap static images use GCJ-02
 * Web Mercator at 256 px per tile. Keep every selected/stored fix in WGS84. */
export function mapProjection(
	{ center, zoom }: Camera,
	width: number,
	height: number,
	amap: boolean,
	places: Place[] = [],
) {
	const focus = amap ? wgs84ToGcj02(center) : center;
	const unit = (256 * 2 ** zoom) / 360;
	const scale = unit / Math.max(0.01, Math.cos(focus.lat * rad));
	function projectGcj(p: Point) {
		return {
			x: width / 2 + wrap(p.lng - focus.lng) * unit,
			y: height / 2 + (amap ? (mercator(focus.lat) - mercator(p.lat)) * unit : (focus.lat - p.lat) * scale),
		};
	}
	const locate = (lng: number, lat: number) => projectGcj(amap ? wgs84ToGcj02({ lng, lat }) : { lng, lat });
	function offset(dx: number, dy: number) {
		const lng = wrap(focus.lng + dx / unit);
		return amap
			? gcj02ToWgs84({ lng, lat: latitude(mercator(focus.lat) - dy / unit) })
			: { lng, lat: limit(focus.lat - dy / scale, 90) };
	}
	return {
		width,
		height,
		level: zoom,
		zoom: 1,
		center,
		locate,
		projectGcj,
		offset,
		scale,
		pins: clusterPins(places, locate),
	};
}

export function fitZoom(scale: number, lat: number) {
	return Math.min(17, Math.max(3, Math.floor(Math.log2((scale * Math.cos(lat * rad) * 360) / 256))));
}
