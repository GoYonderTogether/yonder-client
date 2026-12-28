import { Spinner } from "@yonder/ui-components";
import { ArrowUpRight, ChevronDown, FolderOpen, MapPinPlus, Pin, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useSearchParams } from "react-router";
import { RecallGallery } from "./recall-gallery.tsx";
import { RecallMap } from "./recall-map.tsx";
import { type FileType, fileTypes, modes, type OpenRecord } from "./recall-model.ts";
import { FoldedRows, RecordRow } from "./recall-rows.tsx";
import { RecallTimeline } from "./recall-timeline.tsx";
import { type PersonalRecordQuery, useRecords } from "./records-api.ts";
import "./recall.css";

export function RecallView({
	onOpen,
	onAddPlace,
	onPickPlan,
}: {
	onOpen: OpenRecord;
	onAddPlace?: () => void;
	onPickPlan?: () => void;
}) {
	const { t } = useTranslation();
	const [params, setParams] = useSearchParams();
	const { state } = useLocation();
	const root = useRef<HTMLDivElement>(null);
	const selected = modes.find((m) => m === params.get("mode")) ?? "timeline";
	// Links from the former files filter still resolve to the same gallery.
	const mode = selected === "files" && params.get("type") === "media" ? "media" : selected;
	const type = fileTypes.find((v) => v === params.get("type")) ?? "recent";
	const [tag, setTag] = useState<string>(state?.recallTag ?? "");
	const [expanded, setExpanded] = useState(false);
	const [topic, setTopic] = useState("");
	useEffect(() => {
		if (typeof state?.recallTag === "string") setTag(state.recallTag);
	}, [state?.recallTag]);
	const options: PersonalRecordQuery = {
		view: "all",
		limit: 500,
		...(mode !== "timeline" && { mode }),
		...(mode === "files" && type !== "recent" && { fileType: type }),
	};
	const index = useRecords(options);
	const rows = index.records;
	const tags = useMemo(() => {
		const counts = new Map<string, number>();
		for (const r of rows) for (const name of r.tags) counts.set(name, (counts.get(name) ?? 0) + 1);
		return [...counts].sort((a, b) => b[1] - a[1]);
	}, [rows]);
	const selectedTag = mode === "topics" && !tag ? topic || tags[0]?.[0] : tag;
	const tagged = useRecords({ ...options, ...(selectedTag && { tag: selectedTag }) }, !!selectedTag);
	const query = selectedTag ? tagged : index;
	const records = query.records;
	const hasFilter = !!tag || (mode === "files" && type !== "recent");
	const errors = query.isError && !query.isFetchNextPageError;
	const empty = hasFilter
		? "recall.noMatches"
		: mode === "map"
			? "recall.noPlaces"
			: mode === "topics"
				? "recall.noTags"
				: "recall.empty";
	function choose(next: (typeof modes)[number], fileType: FileType = "recent", keepTag = true) {
		const url = new URLSearchParams(params);
		url.set("view", "recall");
		url.set("mode", next);
		if (next === "files" && fileType !== "recent") url.set("type", fileType);
		else url.delete("type");
		if (!keepTag) setTag("");
		setTopic("");
		setExpanded(false);
		setParams(url, { replace: true, state: keepTag && tag ? { recallTag: tag } : null });
		const scroll = root.current?.closest<HTMLElement>("[data-frame-scroll]");
		if (scroll) scroll.scrollTop = 0;
	}
	function clearTag() {
		if (tag) choose(mode, type, false);
	}
	const reset = () => choose(mode, "recent", false);
	const navigation = (
		<nav className="recall-modes" aria-label={t("recall.modes")}>
			{modes.map((id) => (
				<button
					key={id}
					type="button"
					aria-current={mode === id ? "page" : undefined}
					onClick={() => {
						if (mode !== id) choose(id);
					}}
				>
					{t(id === "media" ? "recall.album" : `recall.${id}`)}
				</button>
			))}
		</nav>
	);
	const timeline = mode === "timeline" && !errors && !query.isPending && records.length > 0;
	return (
		<div className="recall" ref={root}>
			{tag && (
				<button className="recall-tag" aria-label={t("recall.reset")} type="button" onClick={clearTag}>
					<span>#{tag}</span>
					<X size={15} aria-hidden />
				</button>
			)}
			{!timeline && <div className="recall-time-tools">{navigation}</div>}
			{mode === "files" && (
				<>
					<div className="recall-links">
						<Link className="recall-action" to="/memory?view=folders">
							<FolderOpen size={16} />
							{t("recall.openFolders")}
						</Link>
					</div>
					<div className="recall-options">
						{fileTypes.map((f) => (
							<button type="button" key={f} aria-pressed={type === f} onClick={() => choose("files", f)}>
								{t(`recall.${f}`)}
							</button>
						))}
					</div>
				</>
			)}
			{mode === "topics" && (
				<div className="recall-links">
					{onPickPlan && (
						<button type="button" className="recall-action" onClick={onPickPlan}>
							<Pin size={15} />
							{t("recall.pinPlan")}
						</button>
					)}
					<Link className="recall-action" to="/memory/timeline">
						{t("recall.fullTimeline")}
						<ArrowUpRight size={15} />
					</Link>
				</div>
			)}
			{mode === "map" && records.length > 0 && onAddPlace && (
				<div className="recall-links">
					<button type="button" className="recall-action" onClick={onAddPlace}>
						<MapPinPlus size={16} />
						{t("recall.addPlace")}
					</button>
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
								clearTag();
								setTopic(tag);
								setExpanded(false);
							}}
						>
							{tag.split(/[:：]/u).at(-1) || tag}
						</button>
					))}
				</div>
			)}
			{errors ? (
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
					searching={!!tag}
					pageCount={query.data?.pages.length ?? 1}
					hasMore={!!query.hasNextPage}
					loading={query.isFetching}
					failed={query.isFetchNextPageError}
					fetchNext={query.fetchNextPage}
				/>
			) : mode === "map" ? (
				<RecallMap records={records} onOpen={onOpen} initialId={state?.recallLocationId} />
			) : mode === "media" ? (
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
			{mode === "topics" && index.hasNextPage && (
				<button
					type="button"
					className="recall-load"
					disabled={index.isFetchingNextPage}
					onClick={() => void index.fetchNextPage()}
				>
					{t("recall.moreTopics")}
				</button>
			)}
			{!errors && query.hasNextPage && (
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
