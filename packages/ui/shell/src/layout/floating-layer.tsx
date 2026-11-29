import type { ReactNode, Ref } from "react";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";

/** One activity in progress: its expanded content and its collapsed dot, plus its ordering. */
export interface FloatingLayerEntry {
	priority: number;
	content: ReactNode;
	collapsed: ReactNode;
}

type Registry = {
	entries: Map<string, FloatingLayerEntry>;
	listeners: Set<() => void>;
	version: number;
};

type FloatingLayerContextValue = {
	register: (id: string, entry: FloatingLayerEntry) => () => void;
	update: (id: string, entry: FloatingLayerEntry) => void;
	unregister: (id: string) => void;
	registry: Registry;
};

const FloatingLayerContext = createContext<FloatingLayerContextValue | null>(null);

function emit(registry: Registry) {
	registry.version += 1;
	for (const listener of registry.listeners) listener();
}

/**
 * Holds the activities in progress for the whole frame. Business components register themselves with
 * `useFloatingLayer`; the host decides where they go. The registry lives in a ref and pushes changes
 * to subscribers, so registering does not set React state on every render.
 */
export function FloatingLayerProvider({ children }: { children: ReactNode }) {
	const registry = useRef<Registry | null>(null);
	if (!registry.current) registry.current = { entries: new Map(), listeners: new Set(), version: 0 };
	const store = registry.current;

	const register = useCallback(
		(id: string, entry: FloatingLayerEntry) => {
			store.entries.set(id, entry);
			emit(store);
			return () => {
				if (store.entries.delete(id)) emit(store);
			};
		},
		[store],
	);

	const update = useCallback(
		(id: string, entry: FloatingLayerEntry) => {
			if (!store.entries.has(id)) return;
			store.entries.set(id, entry);
			emit(store);
		},
		[store],
	);

	const unregister = useCallback(
		(id: string) => {
			if (store.entries.delete(id)) emit(store);
		},
		[store],
	);

	const value = useMemo(
		() => ({ register, update, unregister, registry: store }),
		[register, update, unregister, store],
	);
	return <FloatingLayerContext.Provider value={value}>{children}</FloatingLayerContext.Provider>;
}

export function useFloatingLayer(): FloatingLayerContextValue {
	const value = useContext(FloatingLayerContext);
	if (!value) throw new Error("useFloatingLayer must be used inside a FloatingLayerProvider");
	return value;
}

/**
 * Registers one activity on mount and keeps its content fresh on every render. Kept as a component so
 * the owner only hands over `content`/`collapsed`; the host decides where they land. The update runs
 * in an effect, so re-rendering the host it triggers never loops back into this component.
 */
export function FloatingLayerSlot({
	id,
	priority,
	content,
	collapsed,
}: {
	id: string;
	priority: number;
	content: ReactNode;
	collapsed: ReactNode;
}) {
	const { register, update } = useFloatingLayer();
	const entry = useRef<FloatingLayerEntry>({ priority, content, collapsed });
	entry.current = { priority, content, collapsed };
	useEffect(() => register(id, entry.current), [id, register]);
	useEffect(() => {
		update(id, entry.current);
	});
	return null;
}

/**
 * Places every registered activity. Only one is expanded at a time — the highest priority that has
 * not been collapsed — and the rest render their dot. The stack sits before the header controls
 * when the content pane has room for it, or above the composer when the pane is narrow.
 */
export function FloatingLayerHost({
	inHeader,
	startInset,
	bottom,
	containerRef,
}: {
	inHeader: boolean;
	/** Width of the visible list column outside the content pane. */
	startInset: number;
	/** The dock/composer offset under the stack on narrow widths; the caller knows the dock height. */
	bottom: string;
	containerRef?: Ref<HTMLDivElement>;
}) {
	const { registry } = useFloatingLayer();
	const [expandedId, setExpandedId] = useState<string | null>(null);
	useSyncExternalStore(
		useCallback(
			(listener: () => void) => {
				registry.listeners.add(listener);
				return () => registry.listeners.delete(listener);
			},
			[registry],
		),
		() => registry.version,
		() => 0,
	);
	const ordered = [...registry.entries.entries()].sort(([aId, a], [bId, b]) =>
		a.priority === b.priority ? aId.localeCompare(bId) : a.priority - b.priority,
	);
	const expanded = ordered.find(([id]) => id === expandedId) ?? ordered[0];
	const collapsed = ordered.filter(([id]) => id !== expanded?.[0]);
	const headerControls = "calc(var(--control-md) + var(--spacing-3) * 2 + var(--spacing-2))";
	return (
		<div
			ref={containerRef}
			data-floating-status={ordered.length > 0 ? "" : undefined}
			className="pointer-events-none absolute z-40 flex items-center gap-[var(--spacing-2)]"
			style={
				inHeader
					? {
							// Measure from the content pane's center so the centered Bot avatar stays clear.
							top: "var(--spacing-3)",
							insetInlineEnd: headerControls,
							maxWidth: `calc((100% - ${startInset}px) / 2 - var(--control-md) - ${headerControls})`,
						}
					: {
							insetInlineStart: startInset,
							insetInlineEnd: 0,
							bottom,
							justifyContent: "center",
							paddingInline: "var(--spacing-3)",
						}
			}
		>
			{expanded ? <div className="pointer-events-auto min-w-0">{expanded[1].content}</div> : null}
			{collapsed.map(([id, entry]) => (
				<button
					key={id}
					type="button"
					data-floating-dot={id}
					aria-label={id}
					onClick={() => setExpandedId(id)}
					className="pointer-events-auto grid size-[28px] shrink-0 place-items-center rounded-[var(--radius-full)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-chrome)] shadow-[var(--shadow-app-icon)]"
				>
					{entry.collapsed}
				</button>
			))}
		</div>
	);
}
