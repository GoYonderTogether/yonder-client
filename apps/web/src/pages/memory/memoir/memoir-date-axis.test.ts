import { expect, test } from "vitest";
import { dateClusters } from "./memoir-date-axis.tsx";

test("nearby date targets share a cluster without dropping any occurrence", () => {
	const points = [
		{ entry: "twenty", date: "2026-11-20", index: 0, position: 0.88 },
		{ entry: "twenty-two", date: "2026-11-22", index: 1, position: 0.9 },
		{ entry: "earlier", date: "2026-09-01", index: 2, position: 0 },
	];
	const groups = dateClusters(points, 680, 48);
	expect(groups).toHaveLength(2);
	expect(groups.flat().map((p) => p.entry)).toEqual(["earlier", "twenty", "twenty-two"]);
	expect(groups[1]?.map((p) => p.date)).toEqual(["2026-11-20", "2026-11-22"]);
	expect(dateClusters(points, 250, 48).flat()).toHaveLength(points.length);
});
