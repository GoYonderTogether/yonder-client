const earthRadius = 6_371_008.8;
const radians = Math.PI / 180;
// A 50 m surface arc expressed as a chord, with a nanometre-scale rounding allowance.
const radius = 2 * earthRadius * Math.sin(50 / (2 * earthRadius)) + 1e-8;
const cell = 2 * radius;

type Center = { readonly latitude: number; readonly longitude: number };
type Anchor = { index: number; x: number; y: number; z: number };

/** Use a separate instance per account and coordinate system. The first sample fixes each center. */
export class PlaceClusters {
	private readonly anchors: Center[] = [];
	private readonly grid = new Map<string, Anchor[]>();

	get centers(): readonly Center[] {
		return this.anchors;
	}

	add(latitude: number, longitude: number): number {
		if (
			!Number.isFinite(latitude) ||
			!Number.isFinite(longitude) ||
			Math.abs(latitude) > 90 ||
			Math.abs(longitude) > 180
		)
			return -1;

		// Earth-centered coordinates keep adjacent samples together at the date line and poles.
		const parallel = earthRadius * Math.cos(latitude * radians);
		const x = parallel * Math.cos(longitude * radians);
		const y = parallel * Math.sin(longitude * radians);
		const z = earthRadius * Math.sin(latitude * radians);
		let nearest = -1;
		let best = radius * radius;
		// Only grid cells intersecting the search cube can contain a matching anchor.
		for (let i = Math.floor((x - radius) / cell); i <= Math.floor((x + radius) / cell); i++) {
			for (let j = Math.floor((y - radius) / cell); j <= Math.floor((y + radius) / cell); j++) {
				for (let k = Math.floor((z - radius) / cell); k <= Math.floor((z + radius) / cell); k++) {
					const bucket = this.grid.get(`${i},${j},${k}`);
					if (!bucket) continue;
					for (const a of bucket) {
						const distance = (a.x - x) ** 2 + (a.y - y) ** 2 + (a.z - z) ** 2;
						if (distance < best || (distance === best && (nearest < 0 || a.index < nearest))) {
							best = distance;
							nearest = a.index;
						}
					}
				}
			}
		}
		if (nearest >= 0) return nearest;

		const key = `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
		const index = this.anchors.length;
		this.anchors.push({ latitude, longitude });
		const bucket = this.grid.get(key) ?? [];
		bucket.push({ index, x, y, z });
		this.grid.set(key, bucket);
		return index;
	}
}
