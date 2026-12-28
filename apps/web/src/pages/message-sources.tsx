import { sourceFaviconUrl } from "@yonder/chat-model";
import { BRANDS, type Run } from "@yonder/protocol";
import { BrandIcon } from "@yonder/ui-components";
import { ChevronDown } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { useOpenMemoryFile } from "./memory/memory-file-detail.tsx";
import { RecordButton } from "./memory/record-source.tsx";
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

function SolidBubbleIcon({ size = 12 }: { size?: number }) {
	return (
		<svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
			<path d="M8 1.75C4.27 1.75 1.25 4.35 1.25 7.56c0 1.48.64 2.83 1.7 3.85-.14.95-.52 1.88-.93 2.47a.35.35 0 0 0 .31.55c1.14-.06 2.38-.42 3.22-.95.77.22 1.6.34 2.45.34 3.73 0 6.75-2.6 6.75-5.81S11.73 1.75 8 1.75Z" />
		</svg>
	);
}

function SolidMicIcon({ size = 12 }: { size?: number }) {
	return (
		<svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
			<rect x="5.25" y="1.4" width="5.5" height="7.9" rx="2.75" />
			<path d="M3.4 7.4a.75.75 0 0 1 .75.75 3.85 3.85 0 0 0 7.7 0 .75.75 0 0 1 1.5 0 5.35 5.35 0 0 1-4.6 5.3v1.15h1.75a.75.75 0 0 1 0 1.5h-5a.75.75 0 0 1 0-1.5h1.75v-1.15a5.35 5.35 0 0 1-4.6-5.3.75.75 0 0 1 .75-.75Z" />
		</svg>
	);
}

function SolidDocIcon({ size = 12 }: { size?: number }) {
	return (
		<svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
			<path d="M4 1.75A1.75 1.75 0 0 0 2.25 3.5v9c0 .97.78 1.75 1.75 1.75h8c.97 0 1.75-.78 1.75-1.75V6.2c0-.46-.18-.91-.51-1.24L10.04 2.26a1.75 1.75 0 0 0-1.24-.51H4Zm1.25 5a.65.65 0 0 1 .65-.65h4.2a.65.65 0 1 1 0 1.3H5.9a.65.65 0 0 1-.65-.65Zm0 2.75a.65.65 0 0 1 .65-.65h4.2a.65.65 0 1 1 0 1.3H5.9a.65.65 0 0 1-.65-.65Zm0 2.75a.65.65 0 0 1 .65-.65h2.6a.65.65 0 1 1 0 1.3H5.9a.65.65 0 0 1-.65-.65Z" />
		</svg>
	);
}

function SolidGlobeIcon({ size = 12 }: { size?: number }) {
	return (
		<svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
			<path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Zm4.82 5.75h-2.16c-.1-1.56-.52-2.97-1.17-3.98a5.02 5.02 0 0 1 3.33 3.98ZM8 3.06c.68.84 1.24 2.38 1.36 4.19H6.64C6.76 5.44 7.32 3.9 8 3.06ZM6.51 3.27c-.65 1.01-1.07 2.42-1.17 3.98H3.18a5.02 5.02 0 0 1 3.33-3.98ZM3.18 8.75h2.16c.1 1.56.52 2.97 1.17 3.98a5.02 5.02 0 0 1-3.33-3.98ZM8 12.94c-.68-.84-1.24-2.38-1.36-4.19h2.72c-.12 1.81-.68 3.35-1.36 4.19Zm1.49-.21c.65-1.01 1.07-2.42 1.17-3.98h2.16a5.02 5.02 0 0 1-3.33 3.98Z" />
		</svg>
	);
}

function SourceGlyph({ kind, url, inRow = false }: { kind: SourceKind; url?: string | undefined; inRow?: boolean }) {
	const [failed, setFailed] = useState(false);

	let inner: ReactNode;
	if (kind === "web") {
		const src = url ? sourceFaviconUrl(url) : null;
		inner =
			src && !failed ? (
				<img
					src={src}
					alt=""
					loading="lazy"
					referrerPolicy="no-referrer"
					className="message-sources-favicon"
					onError={() => setFailed(true)}
				/>
			) : (
				<SolidGlobeIcon size={12} />
			);
	} else if (kind === "message") {
		inner = <SolidBubbleIcon size={12} />;
	} else if (kind === "recording") {
		inner = <SolidMicIcon size={12} />;
	} else if (kind === "memory") {
		inner = <SolidDocIcon size={12} />;
	} else {
		inner = <BrandIcon name={kind.replace(/^record:/u, "")} size={13} />;
	}

	return inRow ? (
		<span className="message-sources-row-box">{inner}</span>
	) : (
		<span className="message-sources-glyph">{inner}</span>
	);
}

export function MessageSources({
	run,
	shared,
	messages,
}: {
	run: Run | null | undefined;
	messages?: SourceMessages | undefined;
	shared?: boolean | undefined;
}) {
	const { t, i18n } = useTranslation();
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
		if (kind.startsWith("record:")) return kind.slice(7);
		if (kind === "web") return t("me.devices.platforms.web");
		if (kind === "recording") return t("meetingRecorder.name");
		if (kind === "message") return t("nav.messages");
		return (
			BRANDS.find((b) => b.id === kind)?.name[i18n.language.startsWith("zh") ? "zh" : "en"] ??
			t("botStatus.memorySources")
		);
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
		<div className="min-w-0 max-w-full text-caption text-[var(--color-text-secondary)]">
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
					{visible.map(([kind, entries], idx) => {
						const firstWeb = kind === "web" && entries[0]?.kind === "web" ? entries[0].source.url : undefined;
						return (
							<span key={kind} className="message-sources-stack-item" style={{ zIndex: visible.length - idx }}>
								<SourceGlyph kind={kind} url={firstWeb} />
							</span>
						);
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
						<MemoryRows entries={localEntries} labelFor={name} conversationId={run?.conversationId} />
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
}: {
	entries: Exclude<SourceEntry, { kind: "web" }>[];
	labelFor: (kind: SourceKind) => string;
	conversationId: string | undefined;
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
		const { messageId, conversationId: id, path, title } = entry.source;
		const label = labelFor(entry.kind);
		const formattedDate =
			entry.timestampMs !== undefined
				? (entry.dateOnly ? dateOnlyFormat : dateTimeFormat).format(new Date(entry.timestampMs))
				: undefined;
		const detail = formattedDate ? `${label} · ${formattedDate}` : label;
		const bucket =
			entry.timestampMs !== undefined ? sourceTimeBucket(entry.timestampMs, nowMs, i18n.language) : undefined;
		const text = title === path ? path.split("/").pop()?.replace(/\.md$/i, "") || title : title;
		const content = (
			<>
				<SourceGlyph kind={entry.kind} inRow />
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
				{entry.source.eventId ? (
					<RecordButton eventId={entry.source.eventId} className="message-sources-row cursor-pointer">
						{content}
					</RecordButton>
				) : !(id && messageId) && !path ? (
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
