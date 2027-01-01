import { sourceFaviconUrl } from "@yonder/chat-model";
import { BRANDS, type ConversationMember, type Run } from "@yonder/protocol";
import { Avatar, ChatGlyph, RecordingGlyph } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown, FileText, Link } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { useOpenMemoryFile } from "./memory/memory-file-detail.tsx";
import {
	RecordButton,
	RecordIcon,
	recordLink,
	useRecordEvidence,
	useRecordLabels,
	useRecordName,
} from "./memory/record-source.tsx";
import { useTileVisible } from "./message-attachment-layout.tsx";
import { messagePreview } from "./message-preview.ts";
import {
	messageSourceGroups,
	type SourceEntry,
	type SourceKind,
	type SourceMessages,
	type SourceTimeBucket,
	sourceHost,
	sourceTimeBucket,
} from "./message-source-groups.ts";
import "./message-sources.css";

function WebGlyph({ url, size }: { url: string | undefined; size: number }) {
	const [status, setStatus] = useState<"loading" | "loaded" | "failed">("loading");
	const src = url && sourceFaviconUrl(url);
	return (
		<>
			{status !== "loaded" && <Link aria-hidden size={size} />}
			{src && status !== "failed" && (
				<img
					src={src}
					alt=""
					width={size}
					height={size}
					loading="lazy"
					referrerPolicy="no-referrer"
					className="message-sources-favicon"
					style={status === "loading" ? { opacity: 0 } : undefined}
					onLoad={(event) => setStatus(event.currentTarget.naturalWidth > 0 ? "loaded" : "failed")}
					onError={() => setStatus("failed")}
				/>
			)}
		</>
	);
}

function SourceGlyph({
	kind,
	url,
	bot,
	inRow = false,
}: {
	kind: SourceKind;
	url?: string | undefined;
	bot?: ConversationMember | undefined;
	inRow?: boolean;
}) {
	const size = inRow ? ICON_SIZE.sm : 12;
	let inner: ReactNode;
	if (kind === "web") {
		inner = <WebGlyph key={url} url={url} size={size} />;
	} else if (kind === "message") {
		inner = bot ? (
			<Avatar kind="bot" name={bot.displayName} src={bot.avatarUrl} size={16} className="message-sources-avatar" />
		) : (
			<ChatGlyph aria-hidden size={size} />
		);
	} else if (kind === "recording") {
		inner = <RecordingGlyph aria-hidden size={size} />;
	} else if (kind === "memory") {
		inner = <FileText aria-hidden size={size} />;
	} else {
		inner = <RecordIcon brand={kind.replace(/^record:/u, "")} size={size} />;
	}

	return <span className={inRow ? "message-sources-row-box" : "message-sources-glyph"}>{inner}</span>;
}

export function MessageSources({
	run,
	shared,
	messages,
	bot,
}: {
	run: Run | null | undefined;
	messages?: SourceMessages | undefined;
	bot?: ConversationMember | undefined;
	shared?: boolean | undefined;
}) {
	const { t } = useTranslation();
	const recordName = useRecordName();
	const id = useId();
	const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
	const anchor = useRef<HTMLButtonElement>(null);
	const { groups, count } = messageSourceGroups(run, messages, shared);
	const open = Boolean(count) && expandedRunId === run?.id;

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			setExpandedRunId(null);
			anchor.current?.focus();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [open]);

	if (!count) return null;
	const listId = `${id}-list`;
	const visible = groups.slice(0, 3);

	function name(kind: SourceKind) {
		if (kind === "web") return t("me.devices.platforms.web");
		if (kind === "recording") return t("meetingRecorder.name");
		if (kind === "message") return t("nav.messages");
		if (kind === "memory") return t("botStatus.memorySources");
		return recordName(kind.replace(/^record:/u, ""));
	}
	const description = groups.map(([kind, entries]) => `${name(kind)} ${entries.length}`).join(" · ");

	const webEntries = groups.flatMap(([kind, entries]) =>
		kind === "web" ? entries.filter((e): e is Extract<SourceEntry, { kind: "web" }> => e.kind === "web") : [],
	);
	const localEntries = groups
		.flatMap(([kind, entries]) =>
			kind === "web" ? [] : entries.filter((e): e is Exclude<SourceEntry, { kind: "web" }> => e.kind !== "web"),
		)
		.sort((a, b) => (b.timestampMs ?? -1) - (a.timestampMs ?? -1));

	return (
		<div className="min-w-0 max-w-full text-caption text-[var(--color-text-secondary)] has-[[data-record-excerpt]]:w-full">
			<button
				ref={anchor}
				data-message-reference=""
				className="message-sources-trigger"
				id={id}
				type="button"
				aria-label={t("messages.sourceCount", { count })}
				aria-description={description}
				title={description}
				aria-expanded={open}
				aria-controls={open ? listId : undefined}
				onClick={() => setExpandedRunId(open ? null : (run?.id ?? null))}
			>
				<span className="message-sources-label">{t("memory.sources")}</span>
				<span className="message-sources-stack" aria-hidden="true">
					{visible.map(([kind, entries]) => {
						const firstWeb = kind === "web" && entries[0]?.kind === "web" ? entries[0].source.url : undefined;
						const sameChat =
							kind === "message" &&
							entries.every((entry) => entry.kind === "message" && entry.source.conversationId === run?.conversationId);
						return <SourceGlyph key={kind} kind={kind} url={firstWeb} bot={sameChat ? bot : undefined} />;
					})}
				</span>
				<span className="message-sources-count">{count}</span>
				<ChevronDown aria-hidden="true" className={`message-sources-chevron${open ? " is-open" : ""}`} />
			</button>
			{open ? (
				// biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users need to scroll the height-limited sources list
				<ul id={listId} aria-labelledby={id} className="message-sources-card scroll-focus" tabIndex={0}>
					{webEntries.map((entry) => (
						<li key={entry.key}>
							<WebRow source={entry.source} />
						</li>
					))}
					{localEntries.length ? (
						<MemoryRows entries={localEntries} labelFor={name} conversationId={run?.conversationId} bot={bot} />
					) : null}
				</ul>
			) : null}
		</div>
	);
}

function SourceText({ title, detail, excerpt = false }: { title: string; detail: string; excerpt?: boolean }) {
	return (
		<span className="message-sources-text">
			<span className={`message-sources-title${excerpt ? " is-excerpt" : ""}`}>{title}</span>
			{detail && detail !== title ? <span className="message-sources-sub">{detail}</span> : null}
		</span>
	);
}

function excerpt(value = "") {
	const text = messagePreview(value.slice(0, 800))
		.replace(/\b(?:https?|codex|file):\/\/[^\s，。！？；、）】》]+/gi, "")
		.trim();
	if (/^(?:消息原文|来源记录|Original message|Source record)$/iu.test(text)) return "";
	const chars = Array.from(text);
	return chars.length > 96 ? `${chars.slice(0, 96).join("").trimEnd()}…` : text;
}

function RecordExcerpt({ eventId, brand, detail }: { eventId: string; brand: string; detail: string }) {
	const { t } = useTranslation();
	const labels = useRecordLabels();
	const { query, records } = useRecordEvidence(eventId, undefined, brand);
	const record = records[0];
	if (!record)
		return <SourceText title={t(query.isFetching ? "app.loading" : "memory.recordMissing")} detail={detail} />;

	const { brand: app, who } = labels(record);
	const { link, preset, thread } = record.context;
	const host = link && recordLink(link.url)?.hostname;
	const title =
		(preset === "link" && excerpt(link?.title)) ||
		excerpt(record.text) ||
		excerpt(link?.title) ||
		excerpt(record.title) ||
		excerpt(thread?.name) ||
		t("memory.recordMissing");
	const context = preset === "link" ? [host] : preset === "feed" ? [who, host] : [who, thread?.name];
	const subtitle = [...new Set([app, ...context].filter((part) => part && part !== title))].join(" · ");
	return <SourceText title={title} detail={subtitle || detail} excerpt />;
}

function RecordRow({
	entry,
	eventId,
	label,
	time,
	bucket,
}: {
	entry: Exclude<SourceEntry, { kind: "web" }>;
	eventId: string;
	label: string;
	time: string | undefined;
	bucket: SourceTimeBucket | undefined;
}) {
	const ref = useRef<HTMLLIElement>(null);
	const { brand } = entry.source;
	const title = excerpt(entry.source.title);
	const needsExcerpt = !!brand && !title;
	const visible = useTileVisible(ref, !needsExcerpt, true);
	const detail = time ? `${label} · ${time}` : label;
	return (
		<li ref={ref} data-record-excerpt={needsExcerpt ? "" : undefined}>
			<RecordButton eventId={eventId} brand={brand} time={time} className="message-sources-row cursor-pointer">
				<SourceGlyph kind={entry.kind} inRow />
				{visible && needsExcerpt ? (
					<RecordExcerpt eventId={eventId} brand={brand} detail={detail} />
				) : (
					<SourceText title={title || detail} detail={detail} excerpt />
				)}
				<TimeBucketTag bucket={bucket} />
			</RecordButton>
		</li>
	);
}

function TimeBucketTag({ bucket }: { bucket: SourceTimeBucket | undefined }) {
	if (!bucket) return null;
	return <span className={`message-sources-bucket is-${bucket.tier}`}>{bucket.label}</span>;
}

function WebRow({ source }: { source: Extract<SourceEntry, { kind: "web" }>["source"] }) {
	const host = sourceHost(source.url);
	const site = source.site?.trim();
	const title = source.title?.trim() || site || host || source.url;
	const detail = site && site !== host && site !== title ? `${site} · ${host}` : host;
	return (
		<a
			className="message-sources-row"
			href={source.url}
			target="_blank"
			rel="noopener noreferrer"
			title={title}
			aria-label={title}
			aria-description={detail}
		>
			<SourceGlyph kind="web" url={source.url} inRow />
			<SourceText title={title} detail={detail} />
		</a>
	);
}

function MemoryRows({
	entries,
	labelFor,
	conversationId,
	bot,
}: {
	entries: Exclude<SourceEntry, { kind: "web" }>[];
	labelFor: (kind: SourceKind) => string;
	conversationId: string | undefined;
	bot: ConversationMember | undefined;
}) {
	const { i18n } = useTranslation();
	const navigate = useNavigate();
	const openFile = useOpenMemoryFile();
	const nowMs = Date.now();
	const dateTimeFormat = new Intl.DateTimeFormat(i18n.language, {
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
	const dateOnlyFormat = new Intl.DateTimeFormat(i18n.language, {
		month: "short",
		day: "numeric",
	});
	return entries.map((entry) => {
		const { messageId, conversationId: id, path, title, eventId } = entry.source;
		const label = labelFor(entry.kind);
		const formattedDate =
			entry.timestampMs !== undefined
				? (entry.dateOnly ? dateOnlyFormat : dateTimeFormat).format(new Date(entry.timestampMs))
				: undefined;
		const detail = formattedDate ? `${label} · ${formattedDate}` : label;
		const bucket =
			entry.timestampMs !== undefined ? sourceTimeBucket(entry.timestampMs, nowMs, i18n.language) : undefined;
		if (eventId)
			return (
				<RecordRow key={entry.key} entry={entry} eventId={eventId} label={label} time={formattedDate} bucket={bucket} />
			);
		const text = title === path ? path.split("/").pop()?.replace(/\.md$/i, "") || title : title;
		const content = (
			<>
				<SourceGlyph kind={entry.kind} inRow bot={id && id === conversationId ? bot : undefined} />
				<SourceText
					title={text}
					detail={detail}
					excerpt={!!messageId || BRANDS.some((b) => b.id === entry.kind && b.kind === "im")}
				/>
				<TimeBucketTag bucket={bucket} />
			</>
		);
		return (
			<li key={entry.key}>
				{!(id && messageId) && !path ? (
					<span className="message-sources-row">{content}</span>
				) : (
					<button
						data-message-reference=""
						type="button"
						className="message-sources-row cursor-pointer"
						title={title}
						onClick={(event) => {
							if (id && messageId) {
								const keyboard = event.detail === 0;
								if (id === conversationId)
									window.dispatchEvent(
										new CustomEvent("yonder:message-jump", {
											detail: { conversationId: id, messageId, keyboard, source: event.currentTarget },
										}),
									);
								else
									void navigate(`/messages/${encodeURIComponent(id)}`, {
										state: { statusMessageId: messageId, keyboard },
									});
							} else if (path) void openFile(path, title);
						}}
					>
						{content}
					</button>
				)}
			</li>
		);
	});
}
