import { Menu } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronUp, Reply, X } from "lucide-react";
import {
	createContext,
	type Dispatch,
	type ReactNode,
	type RefCallback,
	type SetStateAction,
	useContext,
	useMemo,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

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
	if (context === "entry-detail" || context === "file-reading") return true;
	return Boolean(explicitAsk) && context === "main-chat";
}

type Register = (label: string, text: string, picked?: boolean) => RefCallback<Element> | undefined;
const Targets = createContext<Register>(() => undefined);
type Attachment = { source: ReadingSourceItem; prefix: string };
const QuoteHost = createContext<RefCallback<HTMLDivElement> | undefined>(undefined);

export function FileQuoteHost() {
	return <div ref={useContext(QuoteHost)} className="flex items-center" />;
}

const Current = createContext<{
	host: HTMLDivElement | null;
	sources: ReadingSourceItem[];
	attached: Record<string, Attachment>;
	setAttached: Dispatch<SetStateAction<Record<string, Attachment>>>;
}>({ host: null, sources: [], attached: {}, setAttached: () => {} });

export const useReadingSource = () => useContext(Targets);
const excerpt = (text: string, max: number) => {
	const words = text.replace(/\s+/gu, " ").trim();
	return words.length > max ? `${words.slice(0, max).trimEnd()}…` : words;
};

export function ReadingSourceProvider({ children }: { children: ReactNode }) {
	const [host, setHost] = useState<HTMLDivElement | null>(null);
	const [sources, setSources] = useState<ReadingSourceItem[]>([]);
	const [attached, setAttached] = useState<Record<string, Attachment>>({});
	// Visibility limits the picker. Only an explicit selection, never screen position, can pick an item.
	const register = useMemo<Register>(() => {
		if (typeof IntersectionObserver === "undefined") return () => undefined;
		const targets = new Map<Element, ReadingSourceItem>();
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
			<QuoteHost.Provider value={setHost}>
				<Current.Provider value={{ host, sources, attached, setAttached }}>{children}</Current.Provider>
			</QuoteHost.Provider>
		</Targets.Provider>
	);
}
const chip =
	"glass-control mb-[var(--spacing-1)] inline-flex min-w-0 max-w-full self-start items-center gap-[var(--spacing-2)] px-[var(--spacing-3)] min-h-[var(--control-sm)] text-caption text-[var(--color-text-primary)]";
const describe = (s: ReadingSourceItem) => `${s.label} · ${s.text}`;

export interface ReadingSourceChipProps {
	draft: string;
	onDraft: (text: string) => void;
	conversationId: string | undefined;
	disabled: boolean;
	onFocusDraft?: (() => void) | undefined;
	personId?: string | undefined;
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
	draft,
	onDraft,
	conversationId,
	disabled,
	onFocusDraft,
	personId,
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
	const { host, sources, attached, setAttached } = useContext(Current);
	if (!conversationId) return null;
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
	const canAttach = canAttachReadingSource(context, { isMainBot, explicitAsk });
	const blockedContext =
		context === "group-visitor" || context === "task" || context === "settings" || context === "share-confirm";
	const attachmentScope = personId ? `${personId}:${conversationId}` : conversationId;
	const currentAttachment = attached[attachmentScope];
	const active =
		isMainBot && !blockedContext && currentAttachment && draft.startsWith(currentAttachment.prefix)
			? currentAttachment
			: null;
	if (!active && !canAttach) return null;
	const quote = (s: ReadingSourceItem) => {
		const prefix = `【${s.label}】${s.text}\n`;
		setAttached((prev) => ({ ...prev, [attachmentScope]: { source: s, prefix } }));
		onDraft(prefix + draft);
		onFocusDraft?.();
	};
	const label = t("chat.quote");
	if (active)
		return (
			<button
				type="button"
				className={chip}
				data-reading-source
				aria-label={t("chat.cancelQuote")}
				aria-description={active.source.label}
				aria-pressed
				title={active.source.label}
				disabled={disabled}
				onMouseDown={(e) => e.preventDefault()}
				onClick={() => {
					setAttached((prev) => {
						if (!(attachmentScope in prev)) return prev;
						const { [attachmentScope]: _, ...rest } = prev;
						return rest;
					});
					if (draft.startsWith(active.prefix)) onDraft(draft.slice(active.prefix.length));
					onFocusDraft?.();
				}}
			>
				<Reply size={ICON_SIZE.sm} className="shrink-0 text-[var(--color-accent-text)]" aria-hidden />
				<span className="truncate">{active.source.label}</span>
				<X size={ICON_SIZE.sm} className="shrink-0" aria-hidden />
			</button>
		);
	const direct = sources.find((s) => s.picked === true) ?? null;
	if (direct)
		return (
			<button
				type="button"
				className={chip}
				data-reading-source
				aria-label={label}
				aria-description={describe(direct)}
				aria-pressed={false}
				title={describe(direct)}
				disabled={disabled}
				onMouseDown={(e) => e.preventDefault()}
				onClick={() => quote(direct)}
			>
				<Reply size={ICON_SIZE.sm} className="shrink-0 text-[var(--color-accent-text)]" aria-hidden />
				<span className="shrink-0">{label}</span>
				<span className="truncate">{describe(direct)}</span>
			</button>
		);
	const fileSources = context === "file-reading" ? sources.filter((s) => s.picked === undefined) : [];
	if (!fileSources.length) return null;
	const options = new Map(fileSources.map((s) => [JSON.stringify([s.label, s.text]), s]));
	const menu = (
		<Menu
			label={label}
			align={host ? "end" : "start"}
			side={host ? "bottom" : "top"}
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
			trigger={(props) =>
				host ? (
					<button
						{...props}
						type="button"
						disabled={disabled}
						title={label}
						aria-label={label}
						className="glass-control inline-flex size-[var(--control-sm)] items-center justify-center"
						data-reading-source
					>
						<Reply size={ICON_SIZE.md} aria-hidden />
					</button>
				) : (
					<button {...props} type="button" disabled={disabled} className={chip} data-reading-source>
						<Reply size={ICON_SIZE.sm} className="text-[var(--color-accent-text)]" aria-hidden />
						{label}
						<ChevronUp size={ICON_SIZE.sm} aria-hidden />
					</button>
				)
			}
		/>
	);
	return host ? createPortal(menu, host) : menu;
}
