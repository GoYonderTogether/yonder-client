import { Button, IconButton, Spinner } from "@yonder/ui-components";
import { SlidersHorizontal } from "lucide-react";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { memoryFormat } from "../memory/memory-format.ts";
import { messagePreview } from "../message-preview.ts";
import { highlightLabel } from "../search-message-result.tsx";
import { SearchLauncher, SearchPanel } from "../search-surface.tsx";
import { dayBound, dayOf, sourceLabel, sources } from "./recall-model.ts";
import { RecordCover } from "./recall-rows.tsx";
import { recordTitle } from "./record-preview.ts";
import { durationLabel } from "./record-time.ts";
import { type PersonalRecord, type PersonalRecordQuery, useRecords } from "./records-api.ts";
import "./record-search.css";

const kinds = ["all", "note", "recording", "files", "map"] as const;
type Kind = (typeof kinds)[number];
const empty = { from: "", to: "", source: "", tag: "" };
type Filters = typeof empty;
export type RecordSearchReturn = { text: string; kind: Kind; filters: Filters; expanded: boolean; top: number };
type Props = {
	resume: RefObject<RecordSearchReturn | null>;
	onOpen: (r: PersonalRecord, query?: string) => void;
};
export function RecordSearch({ resume, onOpen }: Props) {
	const { t } = useTranslation();
	return (
		<SearchLauncher label={t("recall.search")} initialOpen={Boolean(resume.current)}>
			{({ close, compact, choose }) => (
				<RecordResults compact={compact} close={close} resume={resume} onOpen={(r, q) => choose(() => onOpen(r, q))} />
			)}
		</SearchLauncher>
	);
}

function RecordResults({ compact, close, resume, onOpen }: Props & { compact: boolean; close: () => void }) {
	const { t } = useTranslation();
	const [previous] = useState(() => resume.current);
	useLayoutEffect(() => {
		resume.current = null;
	}, [resume]);
	const list = useRef<HTMLDivElement>(null);
	const [text, setText] = useState(previous?.text ?? "");
	const [kind, setKind] = useState<Kind>(previous?.kind ?? "all");
	const [filters, setFilters] = useState(previous?.filters ?? empty);
	const [expanded, setExpanded] = useState(previous?.expanded ?? false);
	const [q, setQuery] = useState(text.trim());
	useEffect(() => {
		const timer = setTimeout(() => setQuery(text.trim()), 220);
		return () => clearTimeout(timer);
	}, [text]);
	const { from, to, source, tag } = filters;
	const invalid = !!(from && to && from > to);
	const active = !!(from || to || source || tag);
	const show = !!(text.trim() || kind !== "all" || active);
	const typing = q !== text.trim();
	const selected = sources.find((k) => k === source);
	const summary = [
		selected && t(`recall.kind.${selected}`),
		tag && `#${tag}`,
		from && `${t("recall.from")} ${from}`,
		to && `${t("recall.to")} ${to}`,
	]
		.filter(Boolean)
		.join(" · ");
	const options: PersonalRecordQuery = {
		view: "all",
		limit: 50,
		...(q && { q }),
		...(kind === "note" || kind === "recording" ? { kind } : kind !== "all" ? { mode: kind } : {}),
		...(selected && { kind: selected }),
		...(from && { from: dayBound(from) }),
		...(to && { to: dayBound(to, true) }),
		...(tag && { tag }),
	};
	const page = useRecords(options, show && !invalid && !typing);
	const clearFilters = () => {
		setFilters(empty);
		setKind("all");
		setExpanded(false);
	};
	const visit = (r: PersonalRecord) => {
		resume.current = { text, kind, filters, expanded, top: list.current?.scrollTop ?? 0 };
		onOpen(r, r.meetingId && q ? q : undefined);
	};
	const applyFilters = (next: Filters) => {
		if (next.source && source !== next.source) setKind("all");
		setFilters(next);
	};
	return (
		<SearchPanel
			label={t("recall.search")}
			compact={compact}
			close={close}
			query={text}
			onQuery={setText}
			placeholder={t(`records.searchHint.${kind}`)}
			options={kinds.map((id) => ({ id, label: t(`records.searchTypes.${id}`) }))}
			selected={kind}
			onSelect={(id) => {
				setKind(id);
				if (source) setFilters({ ...filters, source: "" });
			}}
			list={list}
			previousTop={previous?.top}
			listKey={JSON.stringify([kind, q, expanded])}
			show={show || expanded}
			extra={
				<IconButton
					className="glass-control"
					aria-label={t("recall.filter")}
					aria-expanded={expanded}
					onClick={() => setExpanded(!expanded)}
				>
					<SlidersHorizontal
						aria-hidden
						className={active || expanded ? "text-[var(--color-accent-text)]" : undefined}
					/>
				</IconButton>
			}
		>
			<div className="record-search">
				{expanded && <SearchFilters value={filters} onChange={applyFilters} />}
				{!expanded && summary && (
					<button type="button" className="record-search-active" onClick={() => setExpanded(true)}>
						{summary}
					</button>
				)}
				{(expanded || active || show) && (
					<div className="record-search-summary">
						{invalid ? (
							<span role="alert">{t("recall.rangeError")}</span>
						) : show && !typing && !page.isPending && !page.isError ? (
							<span role="status">
								{!page.records.length
									? t("recall.noMatches")
									: t(page.hasNextPage ? "messages.loadedMatchesPartial" : "messages.loadedMatches", {
											count: page.records.length,
										})}
							</span>
						) : null}
						{(active || kind !== "all") && (
							<Button variant="link" size="sm" onClick={clearFilters}>
								{t("recall.reset")}
							</Button>
						)}
					</div>
				)}
				{show &&
					!invalid &&
					!typing &&
					(page.isPending ? (
						<Spinner />
					) : page.isError && !page.records.length ? (
						<Button onClick={() => void page.refetch()}>{t("app.retry")}</Button>
					) : (
						<>
							{page.records.map((r) => (
								<SearchHit key={r.id} record={r} q={q} onOpen={visit} />
							))}
							{page.hasNextPage && (
								<Button size="sm" disabled={page.isFetchingNextPage} onClick={() => void page.fetchNextPage()}>
									{t(page.isFetchNextPageError ? "app.retry" : "recall.load")}
								</Button>
							)}
						</>
					))}
			</div>
		</SearchPanel>
	);
}

function SearchFilters({ value, onChange }: { value: Filters; onChange: (f: Filters) => void }) {
	const { t } = useTranslation();
	const topics = useRecords({ view: "all", mode: "topics", limit: 500 });
	const tags = [...new Set(topics.records.flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b));
	const noTags = !tags.length && !value.tag;
	return (
		<div className="record-search-filters">
			<label>
				{t("recall.from")}
				<input type="date" value={value.from} onChange={(e) => onChange({ ...value, from: e.target.value })} />
			</label>
			<label>
				{t("recall.to")}
				<input type="date" value={value.to} onChange={(e) => onChange({ ...value, to: e.target.value })} />
			</label>
			<label>
				{t("recall.source")}
				<select value={value.source} onChange={(e) => onChange({ ...value, source: e.target.value })}>
					<option value="">{t("recall.any")}</option>
					{sources.map((s) => (
						<option key={s} value={s}>
							{t(`recall.kind.${s}`)}
						</option>
					))}
				</select>
			</label>
			<label>
				{t("recall.tag")}
				<select disabled={noTags} value={value.tag} onChange={(e) => onChange({ ...value, tag: e.target.value })}>
					<option value="">
						{topics.isPending ? t("app.loading") : noTags ? t("records.noTags") : t("recall.any")}
					</option>
					{value.tag && !tags.includes(value.tag) && <option value={value.tag}>{value.tag}</option>}
					{tags.map((tag) => (
						<option key={tag} value={tag}>
							{tag}
						</option>
					))}
				</select>
			</label>
			{(topics.hasNextPage || topics.isError) && (
				<Button
					variant="link"
					size="sm"
					disabled={topics.isFetching}
					onClick={() => (topics.hasNextPage ? void topics.fetchNextPage() : void topics.refetch())}
				>
					{t(topics.isError ? "app.retry" : "records.moreTags")}
				</Button>
			)}
		</div>
	);
}

function SearchHit({
	record: r,
	q,
	onOpen,
}: {
	record: PersonalRecord;
	q: string;
	onOpen: (r: PersonalRecord) => void;
}) {
	const { t, i18n } = useTranslation();
	const date = memoryFormat.date(dayOf(r.at), i18n.language, !r.at.startsWith(String(new Date().getFullYear())));
	const title = messagePreview(recordTitle(r, t));
	const label = sourceLabel(r, t, i18n.language);
	const meta = [
		date,
		memoryFormat.time(r.at, i18n.language),
		!r.recordSource && label,
		durationLabel(r.durationMs),
		r.place,
	]
		.filter(Boolean)
		.join(" · ");
	const body = q && r.text && r.text !== r.title ? messagePreview(r.text) : "";
	const offset = body.toLowerCase().indexOf(q.toLowerCase());
	return (
		<button type="button" className="recall-row" data-layout="date" onClick={() => onOpen(r)}>
			<RecordCover record={r} />
			<span className="recall-summary">
				<span>{highlightLabel(title, q)}</span>
				{body && offset >= 0 && (
					<span className="record-search-hit">
						{offset > 18 ? "…" : ""}
						{highlightLabel(body.slice(Math.max(0, offset - 18)), q)}
					</span>
				)}
				<small data-record-source={r.recordSource ? true : undefined}>
					<span>{highlightLabel(meta, q)}</span>
					{r.recordSource && <span>{highlightLabel(label, q)}</span>}
				</small>
			</span>
		</button>
	);
}
