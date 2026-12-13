import { ICON_SIZE } from "@yonder/ui-tokens";
import { Quote, X } from "lucide-react";
import { createContext, type ReactNode, type RefCallback, useContext, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

type Source = { label: string; text: string };
type Register = (label: string, text: string) => RefCallback<Element> | undefined;
const Targets = createContext<Register>(() => undefined);
type Attachment = { scope: string; source: Source; prefix: string };
const Current = createContext<{
	reading: Source | null;
	attached: Attachment | null;
	setAttached: (value: Attachment | null) => void;
}>({ reading: null, attached: null, setAttached: () => {} });

/** Content supplies only the displayed excerpt. Geometry chooses among visible records, never DOM text. */
export const useReadingSource = () => useContext(Targets);

const excerpt = (text: string, max: number) => {
	const words = text.replace(/\s+/gu, " ").trim();
	return words.length > max ? `${words.slice(0, max).trimEnd()}…` : words;
};

export function ReadingSourceProvider({ children }: { children: ReactNode }) {
	const [current, setCurrent] = useState<Source | null>(null);
	const [attached, setAttached] = useState<Attachment | null>(null);
	const register = useMemo<Register>(() => {
		if (typeof IntersectionObserver === "undefined") return () => undefined;
		const targets = new Map<Element, Source>();
		const visible = new Set<Element>();
		const update = () => {
			let chosen: Source | null = null;
			let nearest = Infinity;
			for (const element of visible) {
				const distance = Math.abs(element.getBoundingClientRect().top - window.innerHeight / 4);
				if (distance >= nearest) continue;
				nearest = distance;
				chosen = targets.get(element) ?? null;
			}
			setCurrent((previous) =>
				previous?.label === chosen?.label && previous?.text === chosen?.text ? previous : chosen,
			);
		};
		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting && targets.has(entry.target)) visible.add(entry.target);
					else visible.delete(entry.target);
				}
				update();
			},
			{ threshold: [0, 0.5, 1] },
		);
		return (label, text) => (element) => {
			if (!element || !text.trim()) return;
			const source = { label: excerpt(label, 32), text: excerpt(text, 72) };
			targets.set(element, source);
			observer.observe(element);
			// React replaces callback refs during a render. Only detach nodes that really left the page.
			return () =>
				queueMicrotask(() => {
					if (targets.get(element) !== source) {
						if (visible.has(element)) update();
						return;
					}
					observer.unobserve(element);
					targets.delete(element);
					if (visible.delete(element)) update();
				});
		};
	}, []);
	return (
		<Targets.Provider value={register}>
			<Current.Provider value={{ reading: current, attached, setAttached }}>{children}</Current.Provider>
		</Targets.Provider>
	);
}

export function ReadingSourceChip({
	draft,
	onDraft,
	conversationId,
	recipientName,
	disabled,
	onFocusDraft,
}: {
	draft: string;
	onDraft: (text: string) => void;
	conversationId: string | undefined;
	recipientName: string;
	disabled: boolean;
	onFocusDraft?: () => void;
}) {
	const { t } = useTranslation();
	const { reading, attached, setAttached } = useContext(Current);
	// Only remove our exact addition. Text the user edits belongs to their draft.
	const active = attached && attached.scope === conversationId && draft.startsWith(attached.prefix) ? attached : null;
	const source = active?.source ?? reading;
	return (
		<div className="flex min-w-0 items-center gap-[var(--spacing-2)] px-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
			<span className="max-w-[40%] shrink-0 truncate">{recipientName}</span>
			{source && conversationId ? (
				<button
					type="button"
					data-reading-source
					aria-pressed={Boolean(active)}
					aria-label={t(active ? "chat.cancelQuote" : "chat.quote")}
					aria-description={`${source.label} · ${source.text}`}
					disabled={disabled}
					title={active ? undefined : `${source.label} · ${source.text}`}
					className="flex min-h-[var(--control-sm)] min-w-0 items-center gap-[var(--spacing-1)] rounded-[var(--radius-control-sm)] px-[var(--spacing-2)] hover:bg-[var(--color-bg-hover)] aria-pressed:text-[var(--color-accent-text)]"
					onMouseDown={(event) => event.preventDefault()}
					onClick={() => {
						const prefix = `【${source.label}】${source.text}\n`;
						setAttached(active ? null : { scope: conversationId, source, prefix });
						onDraft(active ? draft.slice(active.prefix.length) : prefix + draft);
						onFocusDraft?.();
					}}
				>
					{active ? (
						<X size={ICON_SIZE.sm} className="shrink-0" aria-hidden />
					) : (
						<Quote size={ICON_SIZE.sm} className="shrink-0" aria-hidden />
					)}
					<span className="shrink-0">{t(active ? "chat.cancelQuote" : "chat.quote")}</span>
					{!active && (
						<span className="truncate">
							{source.label} · {source.text}
						</span>
					)}
				</button>
			) : null}
		</div>
	);
}
