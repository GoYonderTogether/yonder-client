import { IconButton, Spinner } from "@yonder/ui-components";
import {
	ArrowUpRight,
	CalendarDays,
	ChevronDown,
	FolderOpen,
	MapPinPlus,
	Search,
	SlidersHorizontal,
	X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useSearchParams } from "react-router";
import { RecallGallery } from "./recall-gallery.tsx";
import { RecallMap } from "./recall-map.tsx";
import { dayBound, type FileType, fileTypes, modes, type OpenRecord, sources } from "./recall-model.ts";
import { FoldedRows, RecordRow } from "./recall-rows.tsx";
import { RecallTimeline } from "./recall-timeline.tsx";
import { type PersonalRecordQuery, useRecords } from "./records-api.ts";
import "./recall.css";

export function RecallView({ onOpen, onAddPlace }: { onOpen: OpenRecord; onAddPlace?: () => void }) {
	const { t } = useTranslation();
	const [params, setParams] = useSearchParams();
	const { state } = useLocation();
	const root = useRef<HTMLDivElement>(null);
	const searchInput = useRef<HTMLInputElement>(null);
	const mode = modes.find((m) => m === params.get("mode")) ?? "timeline";
	const [search, setSearch] = useState(false);
	const [filter, setFilter] = useState(false);
	const [text, setText] = useState("");
	const [q, setQuery] = useState("");
	const [from, setFrom] = useState("");
	const [to, setTo] = useState("");
	const [source, setSource] = useState("");
	const kind = sources.find((k) => k === source);
	const [tag, setTag] = useState<string>(state?.recallTag ?? "");
	const [type, setType] = useState<FileType>(() => fileTypes.find((v) => v === params.get("type")) ?? "recent");
	const [expanded, setExpanded] = useState(false);
	useEffect(() => {
		if (search) searchInput.current?.focus();
	}, [search]);
	useEffect(() => {
		if (typeof state?.recallTag === "string") setTag(state.recallTag);
	}, [state?.recallTag]);
	const invalid = !!(from && to && from > to);
	const filtered = !!(source || from || to || tag);
	const reset = () => {
		setSource("");
		setFrom("");
		setTo("");
		setTag("");
		setQuery("");
		setText("");
		setType("recent");
		setFilter(false);
	};
	useEffect(() => {
		const timer = setTimeout(() => setQuery(text.trim()), 240);
		return () => clearTimeout(timer);
	}, [text]);
	const options: PersonalRecordQuery = {
		view: "all",
		limit: 500,
		...(mode !== "timeline" && { mode: mode === "files" && type === "media" ? "media" : mode }),
		...(mode === "files" && type !== "recent" && type !== "media" && { fileType: type }),
		...(kind && { kind }),
		...(q && { q }),
		...(from && { from: dayBound(from) }),
		...(to && { to: dayBound(to, true) }),
	};
	// Keep the tag list independent from the exact server-side selection.
	const index = useRecords(options, !invalid);
	const rows = index.records;
	const tags = useMemo(() => {
		const counts = new Map<string, number>();
		for (const r of rows) for (const tag of r.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
		return [...counts].sort((a, b) => b[1] - a[1]);
	}, [rows]);
	const selectedTag = mode === "topics" && !tag ? tags[0]?.[0] : tag;
	const tagged = useRecords({ ...options, ...(selectedTag && { tag: selectedTag }) }, !invalid && !!selectedTag);
	const query = selectedTag ? tagged : index;
	const records = query.records;
	const hasFilter = filtered || !!q || (mode === "files" && type !== "recent");
	const errors = query.isError && !query.isFetchNextPageError;
	const empty = hasFilter
		? "recall.noMatches"
		: mode === "map"
			? "recall.noPlaces"
			: mode === "topics"
				? "recall.noTags"
				: "recall.empty";
	function chooseMode(next: string) {
		if (mode === next) return;
		const url = new URLSearchParams(params);
		url.set("view", "recall");
		url.set("mode", next);
		url.delete("type");
		setTag("");
		setExpanded(false);
		setType("recent");
		setParams(url, { replace: true });
		const scroll = root.current?.closest<HTMLElement>("[data-frame-scroll]");
		if (scroll) scroll.scrollTop = 0;
	}
	return (
		<div className="recall" ref={root}>
			<nav aria-label={t("recall.modes")} className="recall-modes">
				{modes.map((m) => (
					<button type="button" key={m} aria-current={m === mode ? "page" : undefined} onClick={() => chooseMode(m)}>
						{t(`recall.${m}`)}
					</button>
				))}
				<IconButton
					aria-label={t("recall.search")}
					aria-expanded={search}
					onClick={() => {
						if (search) {
							setText("");
							setQuery("");
						}
						setSearch(!search);
					}}
				>
					<Search />
				</IconButton>
				<IconButton
					aria-label={t("recall.filter")}
					data-active={filtered || undefined}
					aria-expanded={filter}
					onClick={() => setFilter(!filter)}
				>
					<SlidersHorizontal />
				</IconButton>
			</nav>
			{search && (
				<div className="recall-search">
					<Search size={17} aria-hidden />
					<input
						ref={searchInput}
						type="search"
						value={text}
						onChange={(e) => setText(e.target.value)}
						placeholder={t("recall.search")}
						aria-label={t("recall.search")}
					/>
					<IconButton
						aria-label={t("app.close")}
						onClick={() => {
							setSearch(false);
							setText("");
							setQuery("");
						}}
					>
						<X />
					</IconButton>
				</div>
			)}
			{filter && (
				<div className="recall-filter">
					<label>
						{t("recall.from")}
						<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
					</label>
					<label>
						{t("recall.to")}
						<input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
					</label>
					<label>
						{t("recall.source")}
						<select value={source} onChange={(e) => setSource(e.target.value)}>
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
						<select value={tag} onChange={(e) => setTag(e.target.value)}>
							<option value="">{t("recall.any")}</option>
							{tag && !tags.some(([name]) => name === tag) && <option value={tag}>{tag}</option>}
							{tags.map(([tag]) => (
								<option key={tag} value={tag}>
									{tag}
								</option>
							))}
						</select>
					</label>
					<button type="button" className="recall-action" onClick={reset}>
						{t("recall.reset")}
					</button>
				</div>
			)}
			{filtered && !filter && (mode !== "topics" || kind || from || to) && (
				<div className="recall-filtered">
					<button type="button" onClick={() => setFilter(true)}>
						<CalendarDays size={15} />
						{[from, to && `– ${to}`, kind && t(`recall.kind.${kind}`), tag && `#${tag}`].filter(Boolean).join(" ")}
					</button>
					<IconButton aria-label={t("recall.reset")} onClick={reset}>
						<X />
					</IconButton>
				</div>
			)}
			{mode === "files" && (
				<>
					<div className="recall-heading">
						<h2>{t("recall.recent")}</h2>
						<Link className="recall-action" to="/memory?view=folders">
							<FolderOpen size={16} />
							{t("recall.openFolders")}
						</Link>
					</div>
					<div className="recall-options">
						{fileTypes.map((f) => (
							<button type="button" key={f} aria-pressed={type === f} onClick={() => setType(f)}>
								{t(f === "recent" ? "recall.any" : `recall.${f}`)}
							</button>
						))}
					</div>
				</>
			)}
			{mode === "topics" && (
				<>
					<div className="recall-heading">
						<h2>{t("recall.life")}</h2>
						<Link className="recall-action" to="/memory/timeline">
							{t("recall.fullTimeline")}
							<ArrowUpRight size={15} />
						</Link>
					</div>
					{tags.length > 0 && (
						<div className="recall-options">
							{tags.map(([tag]) => (
								<button
									key={tag}
									type="button"
									aria-pressed={tag === selectedTag}
									onClick={() => {
										setTag(tag);
										setExpanded(false);
									}}
								>
									{tag.split(/[:：]/u).at(-1) || tag}
								</button>
							))}
						</div>
					)}
				</>
			)}
			{invalid ? (
				<p className="recall-status" role="alert">
					{t("recall.rangeError")}
				</p>
			) : errors ? (
				<div className="recall-status">
					{t("recall.loadError")}{" "}
					<button type="button" className="recall-action" onClick={() => void query.refetch()}>
						{t("app.retry")}
					</button>
				</div>
			) : query.isPending ? (
				<div className="recall-status">
					<Spinner />
				</div>
			) : !records.length ? (
				<div className="recall-status">
					{t(empty)}
					{mode === "map" && !hasFilter && onAddPlace && (
						<button className="recall-action" type="button" onClick={onAddPlace}>
							<MapPinPlus size={16} />
							{t("recall.addPlace")}
						</button>
					)}
					{hasFilter && (
						<button className="recall-action" type="button" onClick={reset}>
							{t("recall.reset")}
						</button>
					)}
				</div>
			) : mode === "timeline" ? (
				<RecallTimeline
					records={records}
					onOpen={onOpen}
					searching={!!q || !!kind || !!tag}
					pageCount={query.data?.pages.length ?? 1}
					hasMore={!!query.hasNextPage}
					loading={query.isFetching}
					failed={query.isFetchNextPageError}
					fetchNext={query.fetchNextPage}
				/>
			) : mode === "map" ? (
				<RecallMap records={records} onOpen={onOpen} initialPlace={state?.recallPlace} />
			) : mode === "files" && type === "media" ? (
				<RecallGallery records={records} onOpen={onOpen} />
			) : mode === "files" ? (
				records.map((r) => <RecordRow key={r.id} record={r} style="file" onOpen={onOpen} />)
			) : (
				<>
					<div className="recall-heading">
						<h2>{t(expanded ? "recall.allSteps" : "recall.highlights")}</h2>
						{records.length > 3 && (
							<button type="button" className="recall-action" onClick={() => setExpanded(!expanded)}>
								{t(expanded ? "recall.highlights" : "recall.allSteps")}
								<ChevronDown size={14} />
							</button>
						)}
					</div>
					<FoldedRows records={records} compact expanded={expanded} onOpen={onOpen} />
				</>
			)}
			{mode === "topics" && index.hasNextPage && !invalid && (
				<button
					type="button"
					className="recall-load"
					disabled={index.isFetchingNextPage}
					onClick={() => void index.fetchNextPage()}
				>
					{t("recall.moreTopics")}
				</button>
			)}
			{!invalid && !errors && query.hasNextPage && (
				<button
					type="button"
					className="recall-load"
					disabled={query.isFetchingNextPage}
					onClick={() => void query.fetchNextPage()}
				>
					{query.isFetchingNextPage ? <Spinner /> : t(query.isFetchNextPageError ? "app.retry" : "recall.load")}
				</button>
			)}
		</div>
	);
}
