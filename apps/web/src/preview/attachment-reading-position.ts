export type ReadingPosition = { page: number; zoom: number; top: number; left: number; width: number };

// These entries contain no document bytes. Only same-session reopening restores progress.
const positions = new Map<string, ReadingPosition>();

export function attachmentReadingPosition(scope: string | undefined, id: string): ReadingPosition | undefined {
	if (!scope) return;
	const key = JSON.stringify([scope, id]);
	const value = positions.get(key) ?? { page: 1, zoom: 1, top: 0, left: 0, width: 0 };
	positions.delete(key);
	positions.set(key, value);
	if (positions.size > 40) {
		const oldest = positions.keys().next().value;
		if (oldest !== undefined) positions.delete(oldest);
	}
	return value;
}
