const active = new Set<symbol>();

export function beginDeviceWork() {
	const work = Symbol();
	active.add(work);
	return () => active.delete(work);
}

export const hasDeviceWork = () => active.size > 0;
