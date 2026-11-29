import { runSources, sourceFaviconUrl } from "@yonder/chat-model";
import type { Run } from "@yonder/protocol";
import { Globe } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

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
	if (!sources.length) return null;
	const open = expandedRunId === run?.id;
	const listId = `${id}-list`;
	return (
		<div className="min-w-0 max-w-full text-caption text-[var(--color-text-secondary)]">
			<button
				className="cursor-pointer hover:underline focus-visible:underline"
				id={id}
				type="button"
				aria-expanded={open}
				aria-controls={open ? listId : undefined}
				onClick={() => setExpandedRunId(open ? null : (run?.id ?? null))}
			>
				{t("messages.sourceCount", { count: sources.length })}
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
								<a
									className="flex items-center gap-[var(--spacing-1)] hover:underline focus-visible:underline"
									href={source.url}
									target="_blank"
									rel="noopener noreferrer"
									title={title}
								>
									<SourceFavicon url={source.url} />
									<span className="truncate">{title}</span>
								</a>
							</li>
						);
					})}
				</ul>
			) : null}
		</div>
	);
}
