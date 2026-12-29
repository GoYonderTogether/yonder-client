import { Check, CircleAlert, TriangleAlert } from "lucide-react";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import "./notice.css";

type Tone = "info" | "success" | "warning" | "error";
type Notice = { key: string; text: string; tone?: Tone; action?: { label: string; run: () => void } };
type EventNotice = Notice & { owner?: symbol | undefined };
type ActiveNotice = EventNotice & { scope: string | undefined; queuedAt: number; turn: { duration: number } };

const NO_NOTICES = { show: (_notice: EventNotice) => {}, dismiss: (_key: string | symbol) => {} };
const NoticeContext = createContext(NO_NOTICES);
const TopNoticeTarget = createContext<HTMLDivElement | null>(null);
const ICONS = { info: null, success: Check, warning: TriangleAlert, error: CircleAlert };
const NOTICE_MS = { info: 1_500, success: 1_500, warning: 4_500, error: 4_500, action: 5_000 };

export function useTopNoticeTarget() {
	return useContext(TopNoticeTarget);
}

export function useAppNotice() {
	return useContext(NoticeContext).show;
}

export function useDismissAppNotice() {
	return useContext(NoticeContext).dismiss;
}

/** Transient feedback belongs to a mounted page or operation, even when its promise outlives it. */
export function useScopedNotice(scope: string) {
	const { show, dismiss } = useContext(NoticeContext);
	const source = useMemo(() => ({ owner: Symbol(scope), active: true, dismiss }), [scope, dismiss]);
	useLayoutEffect(() => {
		source.active = true;
		return () => {
			source.active = false;
			source.dismiss(source.owner);
		};
	}, [source]);
	return useMemo(
		() => ({
			show: (notice: Notice) => {
				if (source.active) show({ ...notice, key: JSON.stringify([scope, notice.key]), owner: source.owner });
			},
			dismiss: (key: string) => {
				if (source.active) dismiss(JSON.stringify([scope, key]));
			},
		}),
		[source, scope, show, dismiss],
	);
}

// A paused action may outlive the event behind it. Never replay a backlog of old prompts.
function pendingAfter(queue: ActiveNotice[], now: number) {
	return queue.slice(1).filter((item) => now - item.queuedAt < 2 * NOTICE_MS.action);
}

export function AppNoticeProvider({ children, scope }: { children: ReactNode; scope?: string | undefined }) {
	const [queue, setQueue] = useState<ActiveNotice[]>([]);
	const visible = queue[0]?.scope === scope ? queue[0] : undefined;
	const [target, setTarget] = useState<HTMLDivElement | null>(null);
	const currentScope = useRef(scope);
	const action = useRef<HTMLButtonElement>(null);
	useLayoutEffect(() => {
		currentScope.current = scope;
	}, [scope]);
	const show = useCallback(
		(next: EventNotice) => {
			if (currentScope.current !== scope) return;
			const queuedAt = Date.now();
			setQueue((pending) => {
				const sameScope = pending.filter((item) => item.scope === scope);
				const prior = sameScope.find((item) => item.key === next.key);
				// Two events may read the same yet retry different objects. Refresh the callback
				// without restarting the timer or announcing the text again.
				const repeat =
					prior &&
					prior.owner === next.owner &&
					prior.text === next.text &&
					prior.tone === next.tone &&
					prior.action?.label === next.action?.label;
				if (repeat && prior.action?.run === next.action?.run) return pending;
				const turn = repeat ? prior.turn : { duration: NOTICE_MS[next.action ? "action" : (next.tone ?? "info")] };
				const event = { ...next, scope, queuedAt, turn };
				return prior ? sameScope.map((item) => (item === prior ? event : item)) : [...sameScope, event];
			});
		},
		[scope],
	);
	const dismiss = useCallback(
		(key: string | symbol) => {
			const matches = (item: ActiveNotice) => item.scope === scope && (item.key === key || item.owner === key);
			const now = Date.now();
			setQueue((pending) => {
				if (!pending.some(matches)) return pending;
				const rest = pending[0] && matches(pending[0]) ? pendingAfter(pending, now) : pending;
				return rest.filter((item) => !matches(item));
			});
		},
		[scope],
	);
	const controls = useMemo(() => ({ show, dismiss }), [show, dismiss]);
	useEffect(() => {
		setQueue((pending) => {
			const current = pending.filter((item) => item.scope === scope);
			return current.length === pending.length ? pending : current;
		});
	}, [scope]);
	const turn = visible?.turn;
	useEffect(() => {
		if (!turn) return;
		// Only the optional shortcut is interactive. The rest of the surface passes clicks through.
		const button = action.current;
		let timer: ReturnType<typeof setTimeout>;
		let hover = false;
		const schedule = () => {
			clearTimeout(timer);
			if (hover || (button && button === document.activeElement)) return;
			timer = setTimeout(() => {
				const now = Date.now();
				setQueue((pending) => (pending[0]?.turn === turn ? pendingAfter(pending, now) : pending));
			}, turn.duration);
		};
		const pointer = (event: MouseEvent) => {
			hover = event.type === "mouseenter";
			schedule();
		};
		schedule();
		button?.addEventListener("mouseenter", pointer);
		button?.addEventListener("mouseleave", pointer);
		button?.addEventListener("focus", schedule);
		button?.addEventListener("blur", schedule);
		return () => {
			clearTimeout(timer);
			button?.removeEventListener("mouseenter", pointer);
			button?.removeEventListener("mouseleave", pointer);
			button?.removeEventListener("focus", schedule);
			button?.removeEventListener("blur", schedule);
		};
	}, [turn]);
	const tone = visible?.tone ?? "info";
	const Icon = ICONS[tone];
	return (
		<NoticeContext.Provider value={controls}>
			<TopNoticeTarget.Provider value={target}>{children}</TopNoticeTarget.Provider>
			<div className="app-notice-viewport" ref={setTarget}>
				<div className="app-notice-status" role="status" aria-atomic="true">
					{visible ? (
						<div key={visible.key} className="app-notice app-notice-surface" data-tone={tone}>
							{Icon && <Icon className="app-notice-icon" aria-hidden="true" />}
							<span>{visible.text}</span>
							{visible.action ? (
								<button
									ref={action}
									className="app-notice-action"
									type="button"
									onClick={() => {
										dismiss(visible.key);
										visible.action?.run();
									}}
								>
									{visible.action.label}
								</button>
							) : null}
						</div>
					) : null}
				</div>
			</div>
		</NoticeContext.Provider>
	);
}
