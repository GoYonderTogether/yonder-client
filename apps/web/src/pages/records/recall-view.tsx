import { IconButton, Menu, type MenuItem, Spinner } from "@yonder/ui-components";
import {
	ArrowUpRight,
	CalendarDays,
	ChevronDown,
	Clock3,
	FolderOpen,
	Hash,
	MapPinned,
	MapPinPlus,
	Pin,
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
import { type PersonalRecord, type PersonalRecordQuery, useRecords } from "./records-api.ts";
import "./recall.css";

export function RecallView({
	onOpen: openRecord,
	onAddPlace,
	onPickPlan,
	searchOpen,
	onSearchOpenChange,
}: {
	onOpen: (record: PersonalRecord, search?: string) => void;
	onAddPlace?: () => void;
	onPickPlan?: () => void;
	searchOpen?: boolean;
	onSearchOpenChange?: (value: boolean) => void;
}) {
	const { t } = useTranslation();
	const [params, setParams] = useSearchParams();
	const { state } = useLocation();
	const root = useRef<HTMLDivElement>(null);
	const searchInput = useRef<HTMLInputElement>(null);
	const mode = modes.find((m) => m === params.get("mode")) ?? "timeline";
	const [localSearch, setLocalSearch] = useState(false);
	const search = searchOpen ?? localSearch;
	const setSearch = onSearchOpenChange ?? setLocalSearch;
	const [filter, setFilter] = useState(false);
	const [text, setText] = useState("");
	const [q, setQuery] = useState("");
	const onOpen: OpenRecord = (record) => (q && record.meetingId ? openRecord(record, q) : openRecord(record));
	const [from, setFrom] = useState("");
	const [to, setTo] = useState("");
	const [source, setSource] = useState("");
	const kind = sources.find((k) => k === source);
	const [tag, setTag] = useState<string>(state?.recallTag ?? "");
	const [type, setType] = useState<FileType>(() => fileTypes.find((v) => v === params.get("type")) ?? "recent");
	const [expanded, setExpanded] = useState(false);
	const [topic, setTopic] = useState("");
	useEffect(() => {
		if (search) {
			const frame = root.current?.closest<HTMLElement>("[data-frame-scroll]");
			if (frame) frame.scrollTop = 0;
			searchInput.current?.focus();
		}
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
		setTopic("");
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
	const selectedTag = mode === "topics" && !tag ? topic || tags[0]?.[0] : tag;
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
		setTopic("");
		setExpanded(false);
		setType("recent");
		setParams(url, { replace: true });
		const scroll = root.current?.closest<HTMLElement>("[data-frame-scroll]");
		if (scroll) scroll.scrollTop = 0;
	}
	const icons = { timeline: Clock3, topics: Hash, map: MapPinned, files: FolderOpen };
	const menuItems: MenuItem[] = modes.map((id) => {
		const Icon = icons[id];
		return { id, label: t(`recall.${id}`), checked: mode === id, icon: <Icon size={16} /> };
	});
	if (onPickPlan) menuItems.push({ id: "plan", label: t("recall.pinPlan"), icon: <Pin size={16} /> });
	const navigation = (
		<Menu
			align="start"
			label={t("recall.modes")}
			items={menuItems}
			onSelect={(id) => (id === "plan" ? onPickPlan?.() : chooseMode(id))}
			trigger={(props) => (
				<button {...props} type="button" className="recall-switch">
					{t(`recall.${mode}`)}
					<ChevronDown size={16} aria-hidden />
				</button>
			)}
		/>
	);
	const timeline = mode === "timeline" && !invalid && !errors && !query.isPending && records.length > 0;
	return (
		<div className="recall" ref={root}>
			{search && (
				<div className="recall-search">
					<Search size={17} aria-hidden />
					<input
						ref={searchInput}
						type="search"
						onKeyDown={(e) => {
							if (!e.nativeEvent.isComposing && (e.key === "Enter" || e.key === "Escape")) setSearch(false);
						}}
						value={text}
						onChange={(e) => setText(e.target.value)}
						placeholder={t("recall.search")}
						aria-label={t("recall.search")}
					/>
					<IconButton
						aria-label={t("recall.filter")}
						aria-expanded={filter}
						data-active={filtered || undefined}
						onClick={() => setFilter(!filter)}
					>
						<SlidersHorizontal />
					</IconButton>
					<IconButton
						aria-label={t("app.close")}
						onClick={() => {
							setSearch(false);
						}}
					>
						<X />
					</IconButton>
				</div>
			)}
			{search && filter && (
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
			{((filtered && (!search || !filter)) || (!search && q)) && (
				<div className="recall-filtered">
					<button
						type="button"
						onClick={() => {
							setSearch(true);
							setFilter(filtered);
						}}
					>
						{q ? <Search size={15} /> : <CalendarDays size={15} />}
						<span>
							{[!search && q, from, to && `– ${to}`, kind && t(`recall.kind.${kind}`), tag && `#${tag}`]
								.filter(Boolean)
								.join(" ")}
						</span>
					</button>
					<IconButton aria-label={t("recall.reset")} onClick={reset}>
						<X />
					</IconButton>
				</div>
			)}
			{!timeline && (
				<div className="recall-time-tools">
					{navigation}
					{mode === "files" && (
						<Link className="recall-action" to="/memory?view=folders">
							<FolderOpen size={16} />
							{t("recall.openFolders")}
						</Link>
					)}
					{mode === "topics" && (
						<Link className="recall-action" to="/memory/timeline">
							{t("recall.fullTimeline")}
							<ArrowUpRight size={15} />
						</Link>
					)}
					{mode === "map" && records.length > 0 && onAddPlace && (
						<button type="button" className="recall-action" onClick={onAddPlace}>
							<MapPinPlus size={16} />
							{t("recall.addPlace")}
						</button>
					)}
				</div>
			)}
			{mode === "files" && (
				<div className="recall-options">
					{fileTypes.map((f) => (
						<button type="button" key={f} aria-pressed={type === f} onClick={() => setType(f)}>
							{t(`recall.${f}`)}
						</button>
					))}
				</div>
			)}
			{mode === "topics" && tags.length > 0 && (
				<div className="recall-options">
					{tags.map(([tag]) => (
						<button
							key={tag}
							type="button"
							aria-pressed={tag === selectedTag}
							onClick={() => {
								setTopic(tag);
								setTag("");
								setExpanded(false);
							}}
						>
							{tag.split(/[:：]/u).at(-1) || tag}
						</button>
					))}
				</div>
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
					navigation={navigation}
					records={records}
					onOpen={onOpen}
					searching={!!(q || kind || tag)}
					pageCount={query.data?.pages.length ?? 1}
					hasMore={!!query.hasNextPage}
					loading={query.isFetching}
					failed={query.isFetchNextPageError}
					fetchNext={query.fetchNextPage}
				/>
			) : mode === "map" ? (
				<RecallMap records={records} onOpen={onOpen} initialId={state?.recallLocationId} />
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
