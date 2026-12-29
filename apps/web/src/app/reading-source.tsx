import { Menu } from "@yonder/ui-components";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { createContext, type ReactNode, type RefCallback, useContext, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { ReplyGlyph } from "../features/shared/action-glyphs.ts";
import type { ReadingQuote } from "./composer-quote.tsx";

export type ReadingSourceContextKind =
	| "main-chat"
	| "group-visitor"
	| "date-or-list"
	| "entry-detail"
	| "file-reading"
	| "task"
	| "settings"
	| "share-confirm";

export type ReadingSourceItem = { label: string; text: string; picked?: boolean | undefined };

export interface ReadingSourceContextInput {
	settings?: boolean | undefined;
	shareConfirm?: boolean | undefined;
	task?: string | null | undefined;
	conversationKind?: "direct" | "group" | "system" | undefined;
	hasVisit?: boolean | undefined;
	isMainBot?: boolean | undefined;
	inPage?: boolean | undefined;
	explicitAsk?: boolean | undefined;
	sources: readonly ReadingSourceItem[];
}

export function classifyReadingSourceContext(input: ReadingSourceContextInput): ReadingSourceContextKind {
	if (input.shareConfirm) return "share-confirm";
	if (input.settings) return "settings";
	if (input.task) return "task";
	if (input.conversationKind === "group" || input.hasVisit) return "group-visitor";
	if (!input.inPage) return "main-chat";
	if (input.sources.some((source) => source.picked === true)) return "entry-detail";
	if (input.sources.some((source) => source.picked === undefined)) return "file-reading";
	return "date-or-list";
}

export function canAttachReadingSource(
	context: ReadingSourceContextKind,
	{ isMainBot, explicitAsk }: Pick<ReadingSourceContextInput, "isMainBot" | "explicitAsk">,
): boolean {
	if (!isMainBot) return false;
	if (context === "date-or-list" || context === "entry-detail" || context === "file-reading") return true;
	return Boolean(explicitAsk) && context === "main-chat";
}

type Register = (label: string, text: string, picked?: boolean) => RefCallback<Element> | undefined;
const Targets = createContext<Register>(() => undefined);
const QuoteHost = createContext<RefCallback<HTMLDivElement> | undefined>(undefined);

/** Documents host their menu here. Timelines only mark the active reading frame. */
export function FileQuoteHost({ timeline = false }: { timeline?: boolean }) {
	return (
		<div
			ref={useContext(QuoteHost)}
			data-quote-host={timeline ? "timeline" : "document"}
			className={timeline ? "hidden" : "flex items-center empty:hidden"}
		/>
	);
}

type VisibleSource = ReadingSourceItem & { element: Element };
const Current = createContext<{ host: HTMLDivElement | null; sources: VisibleSource[] }>({ host: null, sources: [] });

export const useReadingSource = () => useContext(Targets);
const excerpt = (text: string, max: number) => {
	const words = text.replace(/\s+/gu, " ").trim();
	return words.length > max ? `${words.slice(0, max).trimEnd()}…` : words;
};

export function ReadingSourceProvider({ children }: { children: ReactNode }) {
	const [host, setHost] = useState<HTMLDivElement | null>(null);
	const [sources, setSources] = useState<VisibleSource[]>([]);

	// Visibility limits the picker. Only an explicit selection, never screen position, can pick an item.
	const register = useMemo<Register>(() => {
		if (typeof IntersectionObserver === "undefined") return () => undefined;
		const targets = new Map<Element, VisibleSource>();
		const visible = new Set<Element>();
		const update = () => {
			const next = [...visible]
				.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
				.flatMap((el) => targets.get(el) ?? []);
			setSources((prev) =>
				prev.length === next.length &&
				prev.every(
					(s, i) =>
						s.element === next[i]?.element &&
						s.label === next[i]?.label &&
						s.text === next[i]?.text &&
						s.picked === next[i]?.picked,
				)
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
			const source = { element: el, label: excerpt(label, 32), text: excerpt(text, 72), picked };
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
			<QuoteHost.Provider value={setHost}>
				<Current.Provider value={{ host, sources }}>{children}</Current.Provider>
			</QuoteHost.Provider>
		</Targets.Provider>
	);
}
const describe = (s: ReadingSourceItem) => `${s.label} · ${s.text}`;

export interface ReadingSourceChipProps {
	placement: "timeline" | "document";
	readingQuote?: ReadingQuote | undefined;
	onQuote: (quote: ReadingQuote) => void;
	conversationId: string | undefined;
	disabled: boolean;
	onFocusDraft?: (() => void) | undefined;
	task?: string | null | undefined;
	conversationKind?: "direct" | "group" | "system" | undefined;
	hasVisit?: boolean | undefined;
	isMainBot?: boolean | undefined;
	inPage?: boolean | undefined;
	settings?: boolean | undefined;
	shareConfirm?: boolean | undefined;
	explicitAsk?: boolean | undefined;
}

export function ReadingSourceChip({
	placement,
	readingQuote,
	onQuote,
	conversationId,
	disabled,
	onFocusDraft,
	task = null,
	conversationKind,
	hasVisit = false,
	isMainBot = false,
	inPage = false,
	settings = false,
	shareConfirm = false,
	explicitAsk = false,
}: ReadingSourceChipProps) {
	const { t } = useTranslation();
	const { host, sources: visible } = useContext(Current);
	if (!conversationId || !host || host.closest("[inert]")) return null;
	if (host.dataset.quoteHost !== placement) return null;
	const timeline = placement === "timeline";
	const frame = host.closest("[data-shell-frame]");
	const sources = visible.filter(
		({ element, picked }) =>
			(timeline || picked === undefined) &&
			element.closest("[data-shell-frame]") === frame &&
			!element.closest("[inert], [hidden], [aria-hidden=true]"),
	);
	if (!sources.length) return null;
	const context = classifyReadingSourceContext({
		settings,
		shareConfirm,
		task,
		conversationKind,
		hasVisit,
		isMainBot,
		inPage,
		explicitAsk,
		sources,
	});
	if (!canAttachReadingSource(context, { isMainBot, explicitAsk })) return null;
	const label = t("chat.quote");
	const options = new Map(sources.map((s) => [JSON.stringify([s.label, s.text]), s]));
	const menu = (
		<Menu
			label={label}
			align={timeline ? "start" : "end"}
			side={timeline ? "top" : "bottom"}
			className={timeline ? "composer-reading-source" : "self-start"}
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
				if (!item || disabled) return;
				onQuote({ label: item.label, text: item.text });
				onFocusDraft?.();
			}}
			trigger={(props) => (
				<button
					{...props}
					type="button"
					disabled={disabled}
					title={label}
					aria-description={readingQuote ? describe(readingQuote) : undefined}
					aria-label={label}
					className={
						timeline
							? "composer-tool"
							: "glass-control inline-flex size-[var(--control-sm)] items-center justify-center"
					}
					data-reading-source
				>
					<ReplyGlyph size={ICON_SIZE.md} className="icon-scaled" strokeWidth={ICON_STROKE.normal} aria-hidden />
				</button>
			)}
		/>
	);
	return timeline ? menu : createPortal(menu, host);
}
