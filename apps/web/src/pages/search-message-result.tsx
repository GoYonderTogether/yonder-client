import { type MouseEventHandler, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageContent } from "./message-content.tsx";
import type { searchDocument } from "./message-preview.ts";

function matches(text: string, query: string) {
	if (!query) return [];
	const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
	return [...text.matchAll(re)].map((m) => [m.index, m.index + m[0].length] as const);
}
function marked(text: string, start: number, spans: readonly (readonly [number, number])[]) {
	const result: ReactNode[] = [];
	let cursor = 0;
	for (const [a, b] of spans) {
		if (b <= start) continue;
		if (a >= start + text.length) break;
		const left = Math.max(0, a - start),
			right = Math.min(text.length, b - start);
		result.push(
			text.slice(cursor, left),
			<mark data-query-hit key={a}>
				{text.slice(left, right)}
			</mark>,
		);
		cursor = right;
	}
	return result.length ? [...result, text.slice(cursor)] : text;
}
export const highlightLabel = (text: string, query: string) => marked(text, 0, matches(text, query));
export function SearchMessageResult({
	doc,
	attribution,
	title,
	query,
	createdAt,
	locale,
	jump,
}: {
	doc: ReturnType<typeof searchDocument>;
	attribution?: string;
	title?: string;
	query: string;
	createdAt: string;
	locale: string;
	jump: MouseEventHandler<HTMLButtonElement>;
}) {
	const { t } = useTranslation(),
		id = useId(),
		box = useRef<HTMLDivElement>(null),
		inner = useRef<HTMLDivElement>(null);
	const [expanded, setExpanded] = useState(false),
		[overflow, setOverflow] = useState(false);
	const hits = matches(doc.value, query);
	useLayoutEffect(() => {
		const el = box.current,
			content = inner.current;
		if (!el || !content) return;
		const measure = () => {
			const limit = parseFloat(getComputedStyle(content).lineHeight) * 4;
			const height = content.getBoundingClientRect().height;
			setOverflow(height > limit + 1);
			// Start on a complete line near the first hit, never halfway through a glyph.
			const mark = content.querySelector("[data-query-hit]");
			const dy = mark ? mark.getBoundingClientRect().top - content.getBoundingClientRect().top : 0;
			const line = limit / 4;
			el.scrollTop = expanded || dy + line <= limit ? 0 : Math.max(0, dy - line - 2);
			el.toggleAttribute("data-clipped-top", !expanded && el.scrollTop > 1);
			el.toggleAttribute("data-clipped-bottom", !expanded && el.scrollTop + el.clientHeight < height - 1);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(content);
		return () => observer.disconnect();
	}, [expanded]);
	return (
		<div className="search-message-row">
			<div className="search-message-main">
				{title && <span className="wrap-anywhere text-body font-medium">{highlightLabel(title, query)}</span>}
				{attribution && (
					<span className="block text-caption text-[var(--color-text-secondary)] wrap-anywhere">
						{highlightLabel(attribution, query)}
					</span>
				)}
				<div className="search-message-body" id={id} ref={box} data-expanded={expanded || undefined}>
					<div ref={inner}>
						<MessageContent
							body=""
							searchPreview={{
								nodes: doc.nodes,
								highlight: (node, text) => {
									const offset = doc.offsets.get(node);
									return offset === undefined ? text : marked(text, offset, hits);
								},
							}}
						/>
					</div>
				</div>
				{overflow && (
					<button
						type="button"
						className="search-fold"
						aria-controls={id}
						aria-expanded={expanded}
						onClick={() => setExpanded(!expanded)}
					>
						{t(expanded ? "messages.collapseResult" : "messages.expandResult")}
					</button>
				)}
			</div>
			<button type="button" className="search-jump" aria-labelledby={id} onClick={jump} />
			<time dateTime={createdAt}>
				{new Date(createdAt).toLocaleDateString(locale, { month: "numeric", day: "numeric" })}
			</time>
		</div>
	);
}
