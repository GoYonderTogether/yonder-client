import type { Storage } from "@yonder/ui-data";
import { isForeground, subscribeForeground } from "./foreground.ts";

type Poll = (ms: number, durationMs: number, kind: "full" | "active" | "progress" | "error") => void;
let livePoll: Poll | undefined;
export function isRecordingPollObserved(): boolean {
	return livePoll !== undefined;
}
export const reportRecordingPoll: Poll = (ms, durationMs, kind) => livePoll?.(ms, durationMs, kind);

type Counts = [number, number, number, number, number];
const empty = (): Counts => [0, 0, 0, 0, 0];
const limit = 1_000_000;
const utcHour = () => Math.floor(Date.now() / 3_600_000);
const newHour = (hour: number) => ({
	hour,
	pointer: empty(),
	frame: empty(),
	recording: empty(),
	longRecording: empty(),
	full: 0,
	active: 0,
	progress: 0,
	errors: 0,
});
type Hour = ReturnType<typeof newHour>;

function sample(counts: Counts, ms: number) {
	counts[0]++;
	if (ms >= 16) counts[1]++;
	if (ms >= 50) counts[2]++;
	if (ms >= 100) counts[3]++;
	if (ms >= 250) counts[4]++;
}

const count = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= limit;
const valid = (values: Counts) =>
	Array.isArray(values) && values.length === 5 && values.every((n, i) => count(n) && (!i || n <= (values[i - 1] ?? 0)));

function read(raw: string | null, version: string): Hour[] {
	if (!raw || raw.length > 12_288) return [];
	try {
		const data = JSON.parse(raw);
		const rows: Hour[] = data.hours;
		if (data.version !== version || !Array.isArray(rows) || rows.length > 24) return [];
		let previous = -1;
		for (const row of rows) {
			const { hour, pointer, frame, recording, longRecording, full, active, progress, errors } = row;
			if (
				Object.keys(row).length !== 9 ||
				!count(hour) ||
				hour <= previous ||
				![pointer, frame, recording, longRecording].every(valid) ||
				![full, active, progress, errors].every(count) ||
				frame[0] > pointer[0] ||
				recording[0] !== full + active + progress ||
				longRecording.some((n, i) => n > (recording[i] ?? 0))
			)
				return [];
			previous = hour;
		}
		return rows;
	} catch {
		return [];
	}
}

// One bounded value per opt-in. A version change starts a fresh window.
export function createPerformanceHours(storage: Storage, personId: string, version: string) {
	function get(key: string) {
		try {
			return storage.get(key);
		} catch {
			return null;
		}
	}
	const installation = get("installation-id");
	const key = `performance-hours:${JSON.stringify([installation, personId])}`;
	const current = () => !!installation && installation === get("installation-id");
	let hours: Hour[] = [];
	let timer: number | undefined;
	let frame: number | undefined;
	let unsubscribe: (() => void) | undefined;

	function prune(now: number) {
		while ((hours[0]?.hour ?? now) <= now - 24) hours.shift();
		while ((hours.at(-1)?.hour ?? now) > now) hours.pop();
	}
	function flush() {
		if (timer === undefined) return;
		window.clearTimeout(timer);
		timer = undefined;
		prune(utcHour());
		try {
			if (current()) storage.set(key, JSON.stringify({ version, hours }));
		} catch {
			/* Storage may be unavailable. */
		}
	}
	function dirty() {
		timer ??= window.setTimeout(flush, 30_000);
	}
	function slot() {
		const now = utcHour();
		prune(now);
		const last = hours.at(-1);
		if (last?.hour === now) return last;
		const row = newHour(now);
		hours.push(row);
		return row;
	}
	const poll: Poll = (ms, durationMs, kind) => {
		if (!Number.isFinite(ms) || ms < 0 || !Number.isFinite(durationMs) || durationMs < 0) return;
		const row = slot();
		if (kind === "error") {
			if (row.errors === limit) return;
			row.errors++;
		} else {
			if (row.recording[0] === limit) return;
			sample(row.recording, ms);
			if (durationMs >= 30 * 60_000) sample(row.longRecording, ms);
			row[kind]++;
		}
		dirty();
	};
	function pause() {
		if (frame !== undefined) window.cancelAnimationFrame(frame);
		frame = undefined;
		flush();
	}
	return {
		start() {
			if (!current() || unsubscribe) return;
			hours = read(get(key), version);
			livePoll = poll;
			unsubscribe = subscribeForeground(() => {
				if (!isForeground()) pause();
			});
			window.addEventListener("pagehide", pause);
		},
		stop() {
			if (livePoll === poll) livePoll = undefined;
			unsubscribe?.();
			unsubscribe = undefined;
			window.removeEventListener("pagehide", pause);
			pause();
			hours = [];
		},
		clear() {
			hours = [];
			window.clearTimeout(timer);
			timer = undefined;
			try {
				if (get(key) !== null) storage.remove(key);
			} catch {
				/* Best effort when storage is unavailable. */
			}
		},
		pointer(timestamp: number, delay: number) {
			if (livePoll !== poll) return;
			const row = slot();
			if (row.pointer[0] === limit) return;
			sample(row.pointer, delay);
			dirty();
			// At most one pending sample. This measures dispatch through the next callback, not paint.
			if (frame !== undefined || !window.requestAnimationFrame) return;
			frame = window.requestAnimationFrame(() => {
				frame = undefined;
				const elapsed = performance.now() - timestamp;
				if (!isForeground() || !Number.isFinite(elapsed) || elapsed < delay) return;
				sample(row.frame, elapsed);
				dirty();
			});
		},
		snapshot() {
			prune(utcHour());
			return livePoll === poll && current() ? structuredClone(hours) : [];
		},
	};
}
