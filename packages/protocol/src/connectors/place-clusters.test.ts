import { expect, test } from "vitest";
import { PlaceClusters } from "../index.ts";

const degrees = (meters: number) => (meters * 180) / (Math.PI * 6_371_008.8);

test("rejects invalid coordinates without assigning an index", () => {
	const c = new PlaceClusters();
	expect(c.add(NaN, 0)).toBe(-1);
	expect(c.add(0, Infinity)).toBe(-1);
	expect(c.add(-91, 0)).toBe(-1);
	expect(c.add(0, 181)).toBe(-1);
	expect(c.add(0, 0)).toBe(0);
	expect(c.centers).toHaveLength(1);
});

test("includes the 50 m boundary and never moves an anchor to follow a chain", () => {
	const c = new PlaceClusters();
	expect([0, 25, 50, 50.001, 90].map((m) => c.add(0, degrees(m)))).toEqual([0, 0, 0, 1, 1]);
	expect(c.centers).toEqual([
		{ latitude: 0, longitude: 0 },
		{ latitude: 0, longitude: degrees(50.001) },
	]);
});

test("selects the nearest anchor across grid cells, using the earliest on a tie", () => {
	const c = new PlaceClusters();
	expect([40, -40, -4, 0, 4].map((m) => c.add(0, degrees(m)))).toEqual([0, 1, 1, 0, 0]);
});

test("wraps at the date line and tolerates polar longitudes", () => {
	const c = new PlaceClusters();
	expect(c.add(12, 179.9999)).toBe(0);
	expect(c.add(12, -179.9999)).toBe(0);
	expect(c.add(89.9999, -90)).toBe(1);
	expect(c.add(89.9999, 90)).toBe(1);
	expect(new PlaceClusters().add(89.9999, 90)).toBe(0);
});
