import type { MailAuthAttemptView, MailErrorCode } from "@yonder/protocol";
import { useEffect, useRef, useState } from "react";

const BASE_POLL_MS = 1_500;
const MAX_POLL_MS = 15_000;

export function isActiveOAuthState(state: MailAuthAttemptView["state"] | undefined): boolean {
	return state === "awaiting_consent" || state === "exchanging" || state === "verifying";
}

// Status polls omit the initial URL. Keep it only while this same grant is awaiting consent.
function mergeAttempt(prev: MailAuthAttemptView | null, next: MailAuthAttemptView) {
	return next.state === "awaiting_consent" && !next.authorizeUrl && prev?.id === next.id
		? { ...next, authorizeUrl: prev.authorizeUrl }
		: next;
}

export function nextOAuthPollDelayMs(failures: number): number {
	return Math.min(MAX_POLL_MS, BASE_POLL_MS * 2 ** Math.min(failures, 4));
}

export interface UseMailOAuthAttemptOptions {
	pollAttempt: (id: string) => Promise<MailAuthAttemptView>;
	cancelAttempt: (id: string) => Promise<unknown>;
	onCompleted: () => void;
	onErrorCode: (code: MailErrorCode | "unknown") => void;
}

/**
 * Manages a single Gmail OAuth polling attempt with deadline cutoff, offline pause,
 * exponential backoff on transient failures, origin-checked popup notification, and
 * automatic cancellation on unmount.
 */
export function useMailOAuthAttempt({
	pollAttempt,
	cancelAttempt,
	onCompleted,
	onErrorCode,
}: UseMailOAuthAttemptOptions) {
	const [attempt, setAttempt] = useState<MailAuthAttemptView | null>(null);
	const [offline, setOffline] = useState(() => (typeof navigator !== "undefined" ? !navigator.onLine : false));
	const [retrying, setRetrying] = useState(false);
	const [remainingSec, setRemainingSec] = useState<number | null>(null);

	const mountedRef = useRef(true);
	const activeIdRef = useRef<string | null>(null);
	const callbacksRef = useRef({ pollAttempt, cancelAttempt, onCompleted, onErrorCode });
	callbacksRef.current = { pollAttempt, cancelAttempt, onCompleted, onErrorCode };

	const polling = isActiveOAuthState(attempt?.state);
	const pollingAttemptId = polling ? (attempt?.id ?? null) : null;
	const expiresAt = attempt?.expiresAt ?? null;
	activeIdRef.current = pollingAttemptId;

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			if (activeIdRef.current) {
				void callbacksRef.current.cancelAttempt(activeIdRef.current).catch(() => {});
			}
		};
	}, []);

	useEffect(() => {
		if (!pollingAttemptId || !expiresAt) {
			setRemainingSec(null);
			setRetrying(false);
			return;
		}
		const deadline = Date.parse(expiresAt);
		if (!Number.isFinite(deadline)) {
			setRemainingSec(null);
			return;
		}
		const updateCountdown = () => {
			const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1_000));
			setRemainingSec(left);
			if (left === 0 && activeIdRef.current === pollingAttemptId) {
				activeIdRef.current = null;
				setRetrying(false);
				setAttempt((prev) =>
					prev && prev.id === pollingAttemptId
						? { ...prev, state: "expired", errorCode: "oauth_expired", authorizeUrl: null }
						: prev,
				);
				callbacksRef.current.onErrorCode("oauth_expired");
			}
		};
		updateCountdown();
		const tick = setInterval(updateCountdown, 1_000);
		return () => clearInterval(tick);
	}, [pollingAttemptId, expiresAt]);

	useEffect(() => {
		if (!pollingAttemptId) return;
		const id = pollingAttemptId;
		const deadline = expiresAt ? Date.parse(expiresAt) : Number.NaN;
		let disposed = false;
		let inFlight = false;
		let failures = 0;
		let timer: ReturnType<typeof setTimeout> | undefined;

		const schedule = (ms: number) => {
			if (disposed) return;
			if (typeof navigator !== "undefined" && !navigator.onLine) return;
			if (Number.isFinite(deadline) && Date.now() >= deadline) return;
			clearTimeout(timer);
			timer = setTimeout(() => void poll(), ms);
		};

		async function poll() {
			if (disposed || inFlight) return;
			if (typeof navigator !== "undefined" && !navigator.onLine) {
				setOffline(true);
				return;
			}
			if (Number.isFinite(deadline) && Date.now() >= deadline) return;
			inFlight = true;
			clearTimeout(timer);
			try {
				const next = await callbacksRef.current.pollAttempt(id);
				if (disposed || !mountedRef.current) return;
				failures = 0;
				setRetrying(false);
				setAttempt((prev) => mergeAttempt(prev, next));
				if (next.state === "completed") {
					callbacksRef.current.onCompleted();
					return;
				}
				if (next.state === "failed" || next.state === "expired") {
					callbacksRef.current.onErrorCode(next.errorCode ?? (next.state === "expired" ? "oauth_expired" : "unknown"));
					return;
				}
				if (next.state === "cancelled") return;
			} catch {
				if (disposed || !mountedRef.current) return;
				failures += 1;
				setRetrying(true);
			} finally {
				inFlight = false;
			}
			schedule(nextOAuthPollDelayMs(failures));
		}

		const onMsg = (e: MessageEvent) => {
			if (e.origin !== window.location.origin) return;
			if (e.data && typeof e.data === "object" && (e.data as { type?: unknown }).type === "yonder.mail.oauth.done") {
				void poll();
			}
		};
		const onOnline = () => {
			setOffline(false);
			void poll();
		};
		const onOffline = () => {
			setOffline(true);
			clearTimeout(timer);
		};
		const onVisibility = () => {
			if (document.visibilityState === "visible") void poll();
		};

		window.addEventListener("message", onMsg);
		window.addEventListener("online", onOnline);
		window.addEventListener("offline", onOffline);
		document.addEventListener("visibilitychange", onVisibility);
		schedule(BASE_POLL_MS);

		return () => {
			disposed = true;
			clearTimeout(timer);
			window.removeEventListener("message", onMsg);
			window.removeEventListener("online", onOnline);
			window.removeEventListener("offline", onOffline);
			document.removeEventListener("visibilitychange", onVisibility);
		};
	}, [pollingAttemptId, expiresAt]);

	const cancel = () => {
		const id = activeIdRef.current;
		activeIdRef.current = null;
		setAttempt(null);
		setRetrying(false);
		if (id) void callbacksRef.current.cancelAttempt(id).catch(() => {});
	};

	const pollNow = () => {
		if (!pollingAttemptId || (typeof navigator !== "undefined" && !navigator.onLine)) return;
		void callbacksRef.current
			.pollAttempt(pollingAttemptId)
			.then((next) => {
				if (!mountedRef.current || activeIdRef.current !== pollingAttemptId) return;
				setRetrying(false);
				setAttempt((prev) => mergeAttempt(prev, next));
				if (next.state === "completed") callbacksRef.current.onCompleted();
				else if (next.state === "failed" || next.state === "expired") {
					callbacksRef.current.onErrorCode(next.errorCode ?? (next.state === "expired" ? "oauth_expired" : "unknown"));
				}
			})
			.catch(() => {
				if (mountedRef.current) setRetrying(true);
			});
	};

	return { attempt, setAttempt, polling, offline, retrying, remainingSec, cancel, pollNow, activeIdRef };
}
