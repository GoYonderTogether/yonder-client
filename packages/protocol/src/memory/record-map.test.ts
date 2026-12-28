import { expect, test } from "vitest";
import { gcj02ToWgs84, wgs84ToGcj02 } from "./record-map.ts";

test("map projection keeps the original GPS point separate from its display point", () => {
	const gps = Object.freeze({ lat: 39.915, lng: 116.404 });
	const displayed = wgs84ToGcj02(gps);
	expect(displayed.lat).toBeCloseTo(39.916404, 6);
	expect(displayed.lng).toBeCloseTo(116.410244, 6);
	for (const p of [gps, { lat: 31.23, lng: 121.47 }, { lat: 29.65, lng: 91.1 }, { lat: 22.54, lng: 114.06 }]) {
		const selected = gcj02ToWgs84(wgs84ToGcj02(p));
		expect(selected.lat).toBeCloseTo(p.lat, 7);
		expect(selected.lng).toBeCloseTo(p.lng, 7);
	}
	const outside = { lat: 48.86, lng: 2.35 };
	expect(wgs84ToGcj02(outside)).toEqual(outside);
	expect(gcj02ToWgs84(outside)).toEqual(outside);
});
