import type { PersonalRecord } from "@yonder/protocol";

/** The home list is made of entries and live schedules. Only entries stay after unpinning. */
export function recordPinChange(record: PersonalRecord, pinned: boolean) {
	const keep = !record.schedule;
	return {
		id: record.id,
		pinned,
		// Repair old pin-only entries and old saved schedules without changing a valid savedAt.
		...(record.saved !== keep && { saved: keep }),
	};
}
