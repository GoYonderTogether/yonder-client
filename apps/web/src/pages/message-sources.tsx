import { sourceFaviconUrl } from "@yonder/chat-model";
import { BRANDS, type Run } from "@yonder/protocol";
import { BrandIcon, Button } from "@yonder/ui-components";
import { useApi, useMemoryFile, useMessages } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { ChevronDown, FileText, Globe, MessageCircle, Mic } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { usePreviewHistory } from "../preview/use-preview-history.ts";
import { useOpenMemoryFile } from "./memory/memory-file-detail.tsx";
import { MessageAttachments } from "./message-attachments.tsx";
import { externalChatLink, MessageContent } from "./message-content.tsx";
import {
	type MemorySource,
	messageSourceGroups,
	representativeSources,
	type SourceEntry,
	type SourceKind,
	type SourceMessages,
	sourceHost,
} from "./message-source-groups.ts";
import { SourcePopover } from "./message-source-popover.tsx";

const iconSize = "size-[var(--icon-sm)] shrink-0";
const inventoryExcerptPath = /^\/inventory-excerpts\/([0-9a-f]{64})$/;
const row =
	"flex items-center w-full min-w-0 gap-[var(--spacing-2)] py-[var(--spacing-1)] text-start rounded-[var(--radius-control-sm)] hover:text-[var(--color-text-primary)] focus-visible:underline";

function inventoryExcerptId(path: string | undefined) {
	return path ? (inventoryExcerptPath.exec(path)?.[1] ?? null) : null;
}

function SourceFavicon({ url }: { url: string }) {
	const [failed, setFailed] = useState(false);
	const src = sourceFaviconUrl(url);
	return src && !failed ? (
		<img
			className={`${iconSize} object-contain rounded-[var(--radius-control-sm)]`}
			src={src}
			alt=""
			loading="lazy"
			referrerPolicy="no-referrer"
			onError={() => setFailed(true)}
		/>
	) : (
		<Globe className={iconSize} aria-hidden="true" />
	);
}

function SourceIcon({ kind }: { kind: Exclude<SourceKind, "web"> }) {
	const Icon = kind === "recording" ? Mic : kind === "message" ? MessageCircle : kind === "memory" ? FileText : null;
	return Icon ? <Icon aria-hidden="true" className={iconSize} /> : <BrandIcon name={kind} size={16} />;
}

export function MessageSources({
	run,
	messages,
	here,
}: {
	run: Run | null | undefined;
	messages?: SourceMessages | undefined;
	here?: string | undefined;
}) {
	const { t, i18n } = useTranslation();
	const id = useId();
	const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
	const [selected, select] = useState<MemorySource>();
	const anchor = useRef<HTMLButtonElement>(null);
	const dismiss = useCallback(() => setExpandedRunId(null), []);
	const { groups, count } = messageSourceGroups(run, messages, here ? externalChatLink : undefined);
	if (!count) return null;
	const open = expandedRunId === run?.id;
	const listId = `${id}-list`;
	const visible = representativeSources(groups);
	const extra = count - visible.length;
	function name(kind: SourceKind) {
		if (kind === "web") return t("me.devices.platforms.web");
		if (kind === "recording") return t("meetingRecorder.name");
		if (kind === "message") return t("nav.messages");
		return (
			BRANDS.find((b) => b.id === kind)?.name[i18n.language.startsWith("zh") ? "zh" : "en"] ??
			t("botStatus.memorySources")
		);
	}
	const description = groups.map(([kind, entries]) => `${name(kind)} ${entries.length}`).join(" · ");
	return (
		<div className="min-w-0 max-w-full text-caption text-[var(--color-text-secondary)]">
			<button
				ref={anchor}
				data-message-reference=""
				className="flex cursor-pointer items-center max-w-[min(35vw,8rem)] whitespace-nowrap min-h-[var(--control-sm)] gap-[var(--spacing-1)] tabular-nums hover:text-[var(--color-text-primary)] focus-visible:underline"
				id={id}
				type="button"
				aria-label={t("messages.sourceCount", { count })}
				aria-description={description}
				title={description}
				aria-expanded={open}
				aria-controls={open ? listId : undefined}
				onClick={() => setExpandedRunId(open ? null : (run?.id ?? null))}
			>
				<span className="flex items-center -space-x-[calc(var(--spacing-1)/2)]">
					{visible.map((entry) => (
						<span
							key={entry.key}
							className="rounded-[var(--radius-control-sm)] bg-[var(--color-bg-page)] ring-1 ring-[var(--color-bg-page)] [&>img]:size-[var(--icon-md)]"
						>
							{entry.kind === "web" ? <SourceFavicon url={entry.source.url} /> : <SourceIcon kind={entry.kind} />}
						</span>
					))}
				</span>
				{extra > 0 ? <span>+{extra}</span> : null}
				<ChevronDown aria-hidden="true" className={`${iconSize} ${open ? "rotate-180" : ""}`} />
			</button>
			{open ? (
				<SourcePopover anchor={anchor} id={listId} labelId={id} onClose={dismiss}>
					{groups.map(([kind, entries]) =>
						kind === "web" ? (
							entries.map((entry) =>
								entry.kind === "web" ? (
									<li key={entry.key}>
										<WebRow source={entry.source} dismiss={dismiss} />
									</li>
								) : null,
							)
						) : (
							<MemoryRows
								key={kind}
								entries={entries}
								label={name(kind)}
								dismiss={dismiss}
								conversationId={here ?? run?.conversationId}
								read={here ? select : undefined}
								readExcerpt={select}
							/>
						),
					)}
				</SourcePopover>
			) : null}
			{selected && <SourceDetail source={selected} close={() => select(undefined)} />}
		</div>
	);
}

function SourceText({ title, detail, excerpt = false }: { title: string; detail: string; excerpt?: boolean }) {
	return (
		<span className="min-w-0">
			<span className={excerpt ? "line-clamp-2 [overflow-wrap:anywhere]" : "block truncate"}>{title}</span>
			{detail && detail !== title ? (
				<span className="block truncate text-[var(--color-text-tertiary)]">{detail}</span>
			) : null}
		</span>
	);
}

function WebRow({ source, dismiss }: { dismiss: () => void; source: Extract<SourceEntry, { kind: "web" }>["source"] }) {
	const host = sourceHost(source.url);
	const site = source.site?.trim();
	const title = source.title?.trim() || site || host || source.url;
	const detail = site && site !== host && site !== title ? `${site} · ${host}` : host;
	return (
		<a
			className={row}
			href={source.url}
			onClick={dismiss}
			target="_blank"
			rel="noopener noreferrer"
			title={title}
			aria-label={title}
			aria-description={detail}
		>
			<SourceFavicon url={source.url} />
			<SourceText title={title} detail={detail} />
		</a>
	);
}

function MemoryRows({
	entries,
	label,
	conversationId,
	read,
	readExcerpt,
	dismiss,
}: {
	dismiss: () => void;
	read: ((source: MemorySource) => void) | undefined;
	readExcerpt: (source: MemorySource) => void;
	entries: SourceEntry[];
	label: string;
	conversationId: string | undefined;
}) {
	const { i18n } = useTranslation();
	const navigate = useNavigate();
	const openFile = useOpenMemoryFile();
	const format = new Intl.DateTimeFormat(i18n.language, {
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
	return entries.map((entry) => {
		if (entry.kind === "web") return null;
		const { messageId, conversationId: id, path, title } = entry.source;
		const date = entry.createdAt ? new Date(entry.createdAt) : undefined;
		const detail = date && Number.isFinite(date.getTime()) ? `${label} · ${format.format(date)}` : label;
		const text = title === path ? path.split("/").pop()?.replace(/\.md$/i, "") || title : title;
		const content = (
			<>
				<SourceIcon kind={entry.kind} />
				<SourceText
					title={text}
					detail={detail}
					excerpt={!!messageId || BRANDS.some((b) => b.id === entry.kind && b.kind === "im")}
				/>
			</>
		);
		return (
			<li key={entry.key}>
				{!(id && messageId) && !path ? (
					<span className={row}>{content}</span>
				) : (
					<button
						data-message-reference=""
						type="button"
						className={`${row} cursor-pointer`}
						title={title}
						onClick={() => {
							dismiss();
							if (id && messageId) {
								if (id === conversationId)
									window.dispatchEvent(
										new CustomEvent("yonder:message-jump", { detail: { conversationId: id, messageId } }),
									);
								else if (read) read(entry.source);
								else void navigate(`/messages/${encodeURIComponent(id)}`, { state: { statusMessageId: messageId } });
							} else if (path) {
								if (inventoryExcerptId(path)) readExcerpt(entry.source);
								else if (read) read(entry.source);
								else void openFile(path, title);
							}
						}}
					>
						{content}
					</button>
				)}
			</li>
		);
	});
}

// The standalone chat has no workspace panes. Keep the original source picker,
// and open records from outside this conversation in a read-only reader.
function SourceDetail({ source, close }: { source: MemorySource; close: () => void }) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const excerptId = inventoryExcerptId(source.path);
	usePreviewHistory(close);
	return (
		<Overlay
			open
			onClose={close}
			mode={mode}
			title={source.title}
			closeLabel={t("app.close")}
			mobileBackLabel={t("app.back")}
		>
			<div className="p-[var(--spacing-4)]">
				{excerptId ? (
					<SourceInventoryExcerpt key={excerptId} id={excerptId} />
				) : source.path ? (
					<SourceFile path={source.path} />
				) : source.messageId && source.conversationId ? (
					<SourceMessage conversationId={source.conversationId} id={source.messageId} />
				) : null}
			</div>
		</Overlay>
	);
}

function SourceInventoryExcerpt({ id }: { id: string }) {
	const { t } = useTranslation();
	const api = useApi();
	const [text, setText] = useState<string | null>();
	useEffect(() => {
		const controller = new AbortController();
		const load = async () => {
			try {
				const excerpt = await api.inventoryExcerpt(id, controller.signal);
				if (controller.signal.aborted) return;
				setText(excerpt && excerpt.id === id && typeof excerpt.text === "string" ? excerpt.text : null);
			} catch {
				if (controller.signal.aborted) return;
				setText(null);
			}
		};
		void load();
		return () => controller.abort();
	}, [api, id]);
	if (text === undefined) return <p role="status">{t("app.loading")}</p>;
	if (text === null) return <p role="alert">{t("app.loadFailed")}</p>;
	return text.trim() ? (
		<pre className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere] text-[var(--color-text-primary)] [font:inherit]">
			{text}
		</pre>
	) : (
		<p role="status">{t("memory.noContent")}</p>
	);
}

function SourceFile({ path }: { path: string }) {
	const { t } = useTranslation();
	const file = useMemoryFile(path);
	if (file.isPending) return <p role="status">{t("app.loading")}</p>;
	return file.data?.content.trim() ? (
		<MessageContent body={file.data.content} inPlace />
	) : (
		<p role="status">{t(file.isError ? "app.loadFailed" : "memory.noContent")}</p>
	);
}

function SourceMessage({ conversationId, id }: { conversationId: string; id: string }) {
	const { t } = useTranslation();
	const { data, isFetching, isError, hasNextPage, fetchNextPage } = useMessages(conversationId);
	const pages = data?.pages ?? [];
	const row = pages.flatMap((p) => p.items).find((m) => m.conversationId === conversationId && m.id === id);
	const [through, setThrough] = useState(() => pages.length + 3);
	const paused = pages.length >= through;
	useEffect(() => {
		if (!row && !paused && hasNextPage && !isFetching && !isError) void fetchNextPage({ cancelRefetch: false });
	}, [row, paused, hasNextPage, isFetching, isError, fetchNextPage]);
	if (!row && !isError && paused && hasNextPage && !isFetching)
		return <Button onClick={() => setThrough(pages.length + 3)}>{t("messages.searchContinueEarlier")}</Button>;
	if (!row && !isError && (hasNextPage || isFetching)) return <p role="status">{t("chat.loadingHistory")}</p>;
	if (!row || (!row.body?.trim() && !row.attachments.length) || row.recalled || row.outwardDraft || row.type !== "text")
		return <p role="status">{t("chat.quoteUnavailable")}</p>;
	return (
		<>
			{row.body && <MessageContent body={row.body} fromPerson={row.senderKind === "person"} inPlace />}
			<MessageAttachments attachments={row.attachments} self={row.senderKind === "person"} />
		</>
	);
}
