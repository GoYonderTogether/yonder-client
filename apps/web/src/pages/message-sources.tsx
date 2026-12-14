import { runSources, sourceFaviconUrl } from "@yonder/chat-model";
import type { Run } from "@yonder/protocol";
import { Globe } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { useOpenMemoryFile } from "./memory/memory-file-detail.tsx";

const sourceButton =
	"flex max-w-full cursor-pointer items-center gap-[var(--spacing-1)] text-start hover:underline focus-visible:underline";
function sourceHost(url: string) {
	try {
		return new URL(url).host;
	} catch {
		return "";
	}
}

function SourceFavicon({ url }: { url: string }) {
	const [failed, setFailed] = useState(false);
	const src = sourceFaviconUrl(url);
	const size = "size-[var(--icon-sm)] shrink-0";
	return src && !failed ? (
		<img
			className={`${size} object-contain`}
			src={src}
			alt=""
			loading="lazy"
			referrerPolicy="no-referrer"
			onError={() => setFailed(true)}
		/>
	) : (
		<Globe className={`${size} text-[var(--color-text-tertiary)]`} aria-hidden="true" />
	);
}

export function MessageSources({ run }: { run: Run | null | undefined }) {
	const { t } = useTranslation();
	const id = useId();
	const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
	const sources = runSources(run);
	const memory = new Map<string, NonNullable<NonNullable<Run["activity"]>[number]["memorySources"]>[number]>();
	for (const action of run?.activity ?? []) {
		for (const source of action.memorySources ?? []) {
			const key = source.factId ?? source.path ?? source.messageId;
			if (key && !memory.has(key)) memory.set(key, source);
		}
	}
	if (!sources.length && !memory.size) return null;
	const open = expandedRunId === run?.id;
	const listId = `${id}-list`;
	return (
		<div className="min-w-0 max-w-full text-caption text-[var(--color-text-secondary)]">
			<button
				data-message-reference=""
				className={`${sourceButton} min-h-[var(--control-sm)]`}
				id={id}
				type="button"
				aria-expanded={open}
				aria-controls={open ? listId : undefined}
				onClick={() => setExpandedRunId(open ? null : (run?.id ?? null))}
			>
				{t("messages.sourceCount", { count: sources.length + memory.size })}
			</button>
			{open ? (
				<ul
					id={listId}
					aria-labelledby={id}
					className="max-h-[min(calc(6*var(--text-caption--line-height)),42dvh)] overflow-y-auto overscroll-y-contain"
					// biome-ignore lint/a11y/noNoninteractiveTabindex: The bounded list must be keyboard-scrollable.
					tabIndex={0}
				>
					{sources.map((source) => {
						const title = source.title?.trim() || source.site?.trim() || sourceHost(source.url) || source.url;
						return (
							<li key={JSON.stringify([source.url, source.title, source.site])}>
								<a className={sourceButton} href={source.url} target="_blank" rel="noopener noreferrer" title={title}>
									<SourceFavicon url={source.url} />
									<span className="truncate">{title}</span>
								</a>
							</li>
						);
					})}
					{memory.size ? (
						<li>
							<MemorySources entries={[...memory.entries()]} conversationId={run?.conversationId} />
						</li>
					) : null}
				</ul>
			) : null}
		</div>
	);
}

function MemorySources({
	entries,
	conversationId,
}: {
	entries: [string, NonNullable<NonNullable<Run["activity"]>[number]["memorySources"]>[number]][];
	conversationId: string | undefined;
}) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const openFile = useOpenMemoryFile();
	return (
		<>
			<span className="font-medium text-[var(--color-text-primary)]">{t("botStatus.memorySources")}</span>
			<ul>
				{entries.map(([key, source]) => (
					<li key={key}>
						{source.messageId && source.conversationId ? (
							<button
								data-message-reference=""
								type="button"
								className={sourceButton}
								onClick={() => {
									const id = source.conversationId;
									if (!id) return;
									if (conversationId === id)
										window.dispatchEvent(
											new CustomEvent("yonder:message-jump", {
												detail: { conversationId: id, messageId: source.messageId },
											}),
										);
									else
										void navigate(`/messages/${encodeURIComponent(id)}`, {
											state: { statusMessageId: source.messageId },
										});
								}}
							>
								<span className="truncate">{source.title}</span>
							</button>
						) : source.path ? (
							<button
								data-message-reference=""
								type="button"
								className={sourceButton}
								onClick={() => {
									if (source.path) void openFile(source.path, source.title);
								}}
							>
								<span className="truncate">{source.title}</span>
							</button>
						) : (
							<span>{source.title}</span>
						)}
					</li>
				))}
			</ul>
		</>
	);
}
