import type { Endpoints, LocationPolicy, LocationSample } from "@yonder/api-client";

export type Fix = Pick<LocationSample, "latitude" | "longitude" | "horizontalAccuracyMeters" | "acquiredAtMs">;
export type Recording = { id: string; at: number; elapsed: number };
type Receiver = (lease: string, mode: "history" | "recording" | "stop") => Promise<{ samples: Fix[] }>;
type API = Pick<Endpoints, "deviceLocationPolicy" | "submitDeviceLocations">;

function valid(fix: Fix, start: number, end: number) {
	return (
		Number.isSafeInteger(fix.acquiredAtMs) &&
		fix.acquiredAtMs >= start &&
		fix.acquiredAtMs <= end &&
		Number.isFinite(fix.latitude) &&
		Math.abs(fix.latitude) <= 90 &&
		Number.isFinite(fix.longitude) &&
		Math.abs(fix.longitude) <= 180 &&
		Number.isFinite(fix.horizontalAccuracyMeters) &&
		fix.horizontalAccuracyMeters >= 0 &&
		fix.horizontalAccuracyMeters <= 100_000
	);
}

// One instance per signed-in device session. The native collector expires independently
// if the WebView stops polling. Nothing is persisted in browser or account storage.
export function deviceLocationSession(
	api: API,
	deviceId: string,
	exchange: Receiver,
	live: () => boolean,
	syncCurrent?: (policy: LocationPolicy, current: () => boolean) => Promise<void>,
) {
	let pending: LocationSample[] = [];
	let revision: number | undefined;
	let epoch = 0;

	let active: { lease: string; start: number; recording: Recording | null } | undefined;
	let recording: Recording | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;
	let run: AbortController | undefined;
	const allowed = () => !stopped && live();

	function prune(policy?: LocationPolicy) {
		const cutoff = Date.now() - 86_400_000;
		pending = pending.filter((p) => p.acquiredAtMs > cutoff && (!policy || policy[p.source] === true));
	}

	function append(fixes: Fix[], scope: NonNullable<typeof active>, end: number) {
		const audio = scope.recording;
		for (const fix of fixes) {
			if (!valid(fix, scope.start, end)) continue;
			const { latitude, longitude, horizontalAccuracyMeters, acquiredAtMs } = fix;
			const point = { latitude, longitude, horizontalAccuracyMeters, acquiredAtMs };
			pending.push(
				audio
					? {
							...point,
							source: "recording",
							recordingId: audio.id,
							recordingOffsetMs: Math.max(0, Math.round(audio.elapsed + acquiredAtMs - audio.at)),
						}
					: { ...point, source: "history" },
			);
		}
		prune();
		if (pending.length > 600) pending = pending.slice(-600);
	}

	function release(keep: boolean) {
		const previous = active;
		active = undefined;
		if (!previous) return;
		const end = Date.now();
		const oldRevision = revision;
		void exchange(previous.lease, "stop")
			.then(({ samples }) => {
				if (keep && allowed() && revision === oldRevision && samples.length) {
					append(samples, previous, end);
					if (!run) void tick();
				}
			})
			.catch(() => {});
	}

	function close() {
		stopped = true;
		clearTimeout(timer);
		run?.abort();
		release(false);
		pending = [];
	}

	async function tick() {
		if (!allowed()) return close();
		clearTimeout(timer);
		run?.abort();
		const generation = ++epoch;
		const controller = new AbortController();
		run = controller;
		const current = () => allowed() && run === controller;
		const timeout = setTimeout(() => controller.abort(), 15_000);
		let next = 60_000;
		try {
			const policy: LocationPolicy = await api.deviceLocationPolicy(deviceId, controller.signal);
			if (!current() || controller.signal.aborted) return;
			if (
				!Number.isSafeInteger(policy.revision) ||
				policy.revision < 0 ||
				typeof policy.history !== "boolean" ||
				typeof policy.recording !== "boolean"
			) {
				revision = undefined;
				pending = [];
				release(false);
				return;
			}
			// Single fixes have a separate grant. Its discovery must never block sampling.
			void syncCurrent?.(policy, () => allowed() && epoch === generation).catch(() => {});
			if (policy.revision !== revision) {
				revision = policy.revision;
				pending = [];
				release(false);
			}
			const audio = policy.recording ? recording : null;
			if (active && (active.recording?.id !== audio?.id || !(audio || policy.history))) release(false);
			if (audio || policy.history) {
				next = audio ? 10_000 : 60_000;
				active ??= { lease: crypto.randomUUID(), start: Date.now(), recording: audio };
				const scope = active;
				const { samples } = await exchange(scope.lease, audio ? "recording" : "history");
				if (!current() || scope !== active) return;
				append(samples, scope, Date.now());
			} else {
				next = 300_000;
			}
			// The policy lookup can outlast a queued fix even after recording stopped.
			prune(policy);
			if (!pending.length || controller.signal.aborted) return;
			const batch = pending.slice(0, 100);
			const result = await api.submitDeviceLocations(deviceId, revision, batch, controller.signal);
			// A success acknowledges the entire request, even if a recording was
			// deleted in the meantime and its points were intentionally discarded.
			if (current() && Number.isSafeInteger(result.accepted) && result.accepted >= 0 && result.accepted <= batch.length)
				pending = pending.filter((p) => !batch.includes(p));
		} catch (error) {
			if (!current()) return;
			// Offline: keep only unacknowledged observations in this session.
			// Never extend a collector without a fresh policy.
			if (
				error &&
				typeof error === "object" &&
				"status" in error &&
				typeof error.status === "number" &&
				error.status < 500
			) {
				pending = [];
				revision = undefined;
				release(false);
			}
		} finally {
			clearTimeout(timeout);
			if (current()) {
				prune();
				run = undefined;
				timer = setTimeout(tick, pending.length ? Math.min(next, 30_000) : next);
			}
		}
	}

	return {
		refresh: () => void tick(),
		update(next: Recording | null) {
			if (recording?.id === next?.id) return;
			release(true);
			recording = next;
			void tick();
		},
		close,
	};
}
