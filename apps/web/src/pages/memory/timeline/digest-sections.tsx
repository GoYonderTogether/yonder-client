import { messageMarkdownOptions } from "@yonder/chat-presentation";
import { ChevronDown } from "lucide-react";
import Markdown, { type MarkdownToJSX, RuleType } from "markdown-to-jsx";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { EntityLink, EntityText, entityIdOf } from "../memory-entity-link.tsx";
import { quoteText } from "./timeline-metadata.ts";
import "./digest-sections.css";

const time = /^(凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|深夜|半夜|(?:[01]?\d|2[0-3]):[0-5]\d)\s+/u;

export function DigestSection({ section }: { section: string }) {
	const [heading = "", ...lines] = section.trim().split("\n");
	const clean = heading.replaceAll("**", "").replace(/^[★⭐]\ufe0f?\s*/u, "");
	const prefix = time.exec(clean)?.[1];
	const title = clean.replace(time, "");
	const quotes = new Set([quoteText(title)]);
	const body = lines
		.join("\n")
		.replace(/(?:^>[^\n]*(?:\n|$))+/gmu, (block) => {
			const text = quoteText(block.replace(/^>[ \t]?/gmu, ""));
			if (quotes.has(text)) return "";
			quotes.add(text);
			return `> ${text.replaceAll("\n", "\n> ")}\n`;
		})
		.trim();
	return (
		<li className="tl-card tl-digest-section">
			<div className="tl-node">
				<i />
			</div>
			{prefix ? <span className="tl-at">{prefix}</span> : null}
			<div className="tl-body">
				<h3 className="tl-card-title">
					<EntityText text={title} />
				</h3>
				{body ? (
					<Markdown options={options} className="tl-digest-text">
						{body}
					</Markdown>
				) : null}
			</div>
		</li>
	);
}

// Only a run of explicitly emphasised numbers qualifies. Never infer metrics from ordinary prose.
function metric(item: MarkdownToJSX.ASTNode[]) {
	const nodes = item.length === 1 && item[0]?.type === RuleType.paragraph ? item[0].children : item;
	const [number, label] = nodes;
	if (
		nodes.length !== 2 ||
		number?.type !== RuleType.textFormatted ||
		number.tag !== "strong" ||
		label?.type !== RuleType.text
	)
		return;
	const value = number.children[0];
	if (
		number.children.length === 1 &&
		value?.type === RuleType.text &&
		/^\d[\d,.]*%?$/u.test(value.text) &&
		label.text.trim()
	)
		return { value: value.text, label: label.text.trim() };
}

function DigestList({ items }: { items: ReactNode[] }) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const id = useId();
	return (
		<>
			<ul>{items.slice(0, 2)}</ul>
			<ul id={id} hidden={!open}>
				{open ? items.slice(2) : null}
			</ul>
			<button
				type="button"
				className="tl-digest-more"
				aria-expanded={open}
				aria-controls={id}
				onClick={() => setOpen(!open)}
			>
				{open ? t("memory.collapseAll") : t("memory.digestMore", { count: items.length - 2 })}
				<ChevronDown aria-hidden size={15} className={open ? "rotate-180" : undefined} />
			</button>
		</>
	);
}

const options: MarkdownToJSX.Options = {
	...messageMarkdownOptions,
	forceBlock: true,
	forceWrapper: true,
	overrides: { img: () => null },
	renderRule(next, node, renderChildren, state) {
		if (node.type === RuleType.link) {
			const id = entityIdOf(node.target ?? "");
			const text = node.children[0];
			return id && text?.type === RuleType.text ? (
				<EntityLink key={state.key} id={id} text={text.text} />
			) : (
				<span key={state.key}>{renderChildren(node.children, state)}</span>
			);
		}
		if (node.type !== RuleType.unorderedList) return next();
		if (node.items.length > 3) {
			const items: ReactNode[] = [];
			for (const row of node.items) items.push(<li key={items.length}>{renderChildren(row, state)}</li>);
			return <DigestList key={state.key} items={items} />;
		}
		const metrics = node.items.map(metric);
		if (metrics.length < 2 || metrics.some((m) => !m)) return next();
		return (
			<dl key={state.key} className="tl-digest-metrics">
				{metrics.map(
					(m) =>
						m && (
							<div key={m.label}>
								<dt>{m.label}</dt>
								<dd>{m.value}</dd>
							</div>
						),
				)}
			</dl>
		);
	},
};
