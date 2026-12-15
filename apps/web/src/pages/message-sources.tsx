import { sourceFaviconUrl } from "@yonder/chat-model";
import { BRANDS, type Run } from "@yonder/protocol";
import { BrandIcon } from "@yonder/ui-components";
import { ChevronDown, FileText, Globe, MessageCircle, Mic } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { useOpenMemoryFile } from "./memory/memory-file-detail.tsx";
import {
	messageSourceGroups,
	type SourceEntry,
	type SourceKind,
	type SourceMessages,
	sourceHost,
} from "./message-source-groups.ts";

const iconSize = "size-[var(--icon-sm)] shrink-0";
const row =
	"flex items-center w-full min-w-0 gap-[var(--spacing-2)] py-[var(--spacing-1)] text-start rounded-[var(--radius-control-sm)] hover:text-[var(--color-text-primary)] focus-visible:underline";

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

function SiteStack({ entries }: { entries: SourceEntry[] }) {
	const hosts = new Map<string, string>();
	for (const entry of entries) {
		if (entry.kind === "web") hosts.set(sourceHost(entry.source.url), entry.source.url);
		if (hosts.size === 3) break;
	}
	return (
		<span className="flex -space-x-[var(--spacing-1)]">
			{[...hosts].map(([host, url]) => (
				<span key={host} className="rounded-full bg-[var(--color-bg-page)]">
					<SourceFavicon url={url} />
				</span>
			))}
		</span>
	);
}

export function MessageSources({
	run,
	messages,
}: {
	run: Run | null | undefined;
	messages?: SourceMessages | undefined;
}) {
	const { t, i18n } = useTranslation();
	const id = useId();
	const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
	const { groups, count } = messageSourceGroups(run, messages);
	if (!count) return null;
	const open = expandedRunId === run?.id;
	const listId = `${id}-list`;
	const visible = groups.slice(0, 3);
	const extra = count - visible.reduce((total, [, entries]) => total + entries.length, 0);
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
				data-message-reference=""
				className="flex flex-wrap cursor-pointer items-center max-w-full min-h-[var(--control-sm)] gap-[var(--spacing-2)] hover:text-[var(--color-text-primary)] focus-visible:underline"
				id={id}
				type="button"
				aria-label={t("messages.sourceCount", { count })}
				aria-description={description}
				title={description}
				aria-expanded={open}
				aria-controls={open ? listId : undefined}
				onClick={() => setExpandedRunId(open ? null : (run?.id ?? null))}
			>
				{t("memory.sources")}
				{visible.map(([kind, entries]) => (
					<span key={kind} className="inline-flex items-center gap-[var(--spacing-1)] tabular-nums">
						{kind === "web" ? <SiteStack entries={entries} /> : <SourceIcon kind={kind} />}
						{entries.length}
					</span>
				))}
				{extra > 0 ? <span>+{extra}</span> : null}
				<ChevronDown aria-hidden="true" className={`${iconSize} ${open ? "rotate-180" : ""}`} />
			</button>
			{open ? (
				<ul
					id={listId}
					aria-labelledby={id}
					className="max-h-[min(calc(12*var(--text-caption--line-height)),42dvh)] overflow-y-auto overscroll-y-contain"
					// biome-ignore lint/a11y/noNoninteractiveTabindex: The bounded list must be keyboard-scrollable.
					tabIndex={0}
				>
					{groups.map(([kind, entries]) =>
						kind === "web" ? (
							entries.map((entry) =>
								entry.kind === "web" ? (
									<li key={entry.key}>
										<WebRow source={entry.source} />
									</li>
								) : null,
							)
						) : (
							<MemoryRows key={kind} entries={entries} label={name(kind)} conversationId={run?.conversationId} />
						),
					)}
				</ul>
			) : null}
		</div>
	);
}

function SourceText({ title, detail }: { title: string; detail: string }) {
	return (
		<span className="min-w-0">
			<span className="block truncate">{title}</span>
			{detail && detail !== title ? (
				<span className="block truncate text-[var(--color-text-tertiary)]">{detail}</span>
			) : null}
		</span>
	);
}

function WebRow({ source }: { source: Extract<SourceEntry, { kind: "web" }>["source"] }) {
	const host = sourceHost(source.url);
	const site = source.site?.trim();
	const title = source.title?.trim() || site || host || source.url;
	const detail = site && site !== host && site !== title ? `${site} · ${host}` : host;
	return (
		<a
			className={row}
			href={source.url}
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
}: {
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
				<SourceText title={text} detail={detail} />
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
							if (id && messageId) {
								if (id === conversationId)
									window.dispatchEvent(
										new CustomEvent("yonder:message-jump", { detail: { conversationId: id, messageId } }),
									);
								else void navigate(`/messages/${encodeURIComponent(id)}`, { state: { statusMessageId: messageId } });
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
