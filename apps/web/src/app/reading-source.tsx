import { Menu } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronUp, Reply, X } from "lucide-react";
import { createContext, type ReactNode, type RefCallback, useContext, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

type Source = { label: string; text: string; picked?: boolean | undefined };
type Register = (label: string, text: string, picked?: boolean) => RefCallback<Element> | undefined;
const Targets = createContext<Register>(() => undefined);
type Attachment = { scope: string; source: Source; prefix: string };
const Current = createContext<{
	sources: Source[];
	attached: Attachment | null;
	setAttached: (value: Attachment | null) => void;
}>({ sources: [], attached: null, setAttached: () => {} });

export const useReadingSource = () => useContext(Targets);
const excerpt = (text: string, max: number) => {
	const words = text.replace(/\s+/gu, " ").trim();
	return words.length > max ? `${words.slice(0, max).trimEnd()}…` : words;
};

export function ReadingSourceProvider({ children }: { children: ReactNode }) {
	const [sources, setSources] = useState<Source[]>([]);
	const [attached, setAttached] = useState<Attachment | null>(null);
	// Visibility limits the picker. Only an explicit selection, never screen position, can pick an item.
	const register = useMemo<Register>(() => {
		if (typeof IntersectionObserver === "undefined") return () => undefined;
		const targets = new Map<Element, Source>();
		const visible = new Set<Element>();
		const update = () => {
			const next = [...visible]
				.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
				.flatMap((el) => targets.get(el) ?? []);
			setSources((prev) =>
				prev.length === next.length &&
				prev.every((s, i) => s.label === next[i]?.label && s.text === next[i]?.text && s.picked === next[i]?.picked)
					? prev
					: next,
			);
		};
		const observer = new IntersectionObserver((entries) => {
			for (const entry of entries) {
				if (entry.isIntersecting && targets.has(entry.target)) visible.add(entry.target);
				else visible.delete(entry.target);
			}
			update();
		});
		return (label, text, picked) => (el) => {
			if (!el || !text.trim()) return;
			const source = { label: excerpt(label, 32), text: excerpt(text, 72), picked };
			targets.set(el, source);
			observer.observe(el);
			return () =>
				queueMicrotask(() => {
					if (targets.get(el) !== source) {
						if (visible.has(el)) update();
						return;
					}
					targets.delete(el);
					observer.unobserve(el);
					if (visible.delete(el)) update();
				});
		};
	}, []);
	return (
		<Targets.Provider value={register}>
			<Current.Provider value={{ sources, attached, setAttached }}>{children}</Current.Provider>
		</Targets.Provider>
	);
}
const chip =
	"glass-control mb-[var(--spacing-1)] inline-flex min-w-0 max-w-full self-start items-center gap-[var(--spacing-2)] px-[var(--spacing-3)] min-h-[var(--control-sm)] text-caption text-[var(--color-text-primary)]";
const describe = (s: Source) => `${s.label} · ${s.text}`;

export function ReadingSourceChip({
	draft,
	onDraft,
	conversationId,
	disabled,
	onFocusDraft,
}: {
	draft: string;
	onDraft: (text: string) => void;
	conversationId: string | undefined;
	disabled: boolean;
	onFocusDraft?: () => void;
}) {
	const { t } = useTranslation();
	const { sources, attached, setAttached } = useContext(Current);
	const active = attached && attached.scope === conversationId && draft.startsWith(attached.prefix) ? attached : null;
	if (!conversationId || (!active && !sources.length)) return null;
	const quote = (s: Source) => {
		const prefix = `【${s.label}】${s.text}\n`;
		setAttached({ scope: conversationId, source: s, prefix });
		onDraft(prefix + draft);
		onFocusDraft?.();
	};
	const label = t("chat.quote");
	const direct =
		active?.source ??
		sources.find((s) => s.picked) ??
		(sources.length === 1 && sources[0]?.picked === undefined ? sources[0] : null);
	if (direct)
		return (
			<button
				type="button"
				className={chip}
				data-reading-source
				aria-label={active ? t("chat.cancelQuote") : label}
				aria-description={describe(direct)}
				aria-pressed={!!active}
				title={describe(direct)}
				disabled={disabled}
				onMouseDown={(e) => e.preventDefault()}
				onClick={() => {
					if (!active) return quote(direct);
					setAttached(null);
					onDraft(draft.slice(active.prefix.length));
					onFocusDraft?.();
				}}
			>
				<Reply size={ICON_SIZE.sm} className="shrink-0 text-[var(--color-accent-text)]" aria-hidden />
				{!active && <span className="shrink-0">{label}</span>}
				<span className="truncate">{describe(direct)}</span>
				{active && <X size={ICON_SIZE.sm} className="shrink-0" aria-hidden />}
			</button>
		);
	const options = new Map(sources.map((s) => [JSON.stringify([s.label, s.text]), s]));
	return (
		<Menu
			label={label}
			align="start"
			side="top"
			className="self-start"
			surfaceClassName="min-w-0! w-[min(var(--width-menu),80vw)] max-h-[40dvh] overflow-y-auto overscroll-contain"
			items={[...options].map(([id, s]) => ({
				id,
				label: describe(s),
				labelContent: (
					<span className="block whitespace-normal [overflow-wrap:anywhere]">
						<span className="block text-caption text-[var(--color-text-secondary)]">{s.label}</span>
						{s.text}
					</span>
				),
			}))}
			onSelect={(id) => {
				const item = options.get(id);
				if (item) quote(item);
			}}
			trigger={(props) => (
				<button {...props} type="button" disabled={disabled} className={chip} data-reading-source>
					<Reply size={ICON_SIZE.sm} className="text-[var(--color-accent-text)]" aria-hidden />
					{label}
					<ChevronUp size={ICON_SIZE.sm} aria-hidden />
				</button>
			)}
		/>
	);
}
