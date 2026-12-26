import { messageMarkdownOptions } from "@yonder/chat-presentation";
import type { MemoryFileContent } from "@yonder/protocol";
import { ImageOff } from "lucide-react";
import Markdown, { type MarkdownToJSX, RuleType } from "markdown-to-jsx";
import { useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { ProductLinkContext } from "../../app/product-links.ts";
import { useReadingSource } from "../../app/reading-source.tsx";
import { useAppNotice } from "../../features/shared/notice.tsx";
import { ProductReference } from "../product-reference.tsx";
import { isSiteRecordingLink, RecordingReference } from "../recording-reference.tsx";
import { markdownSources } from "../source-reference.tsx";
import { EntityLink, entityIdOf } from "./memory-entity-link.tsx";
import { quoteText } from "./timeline/timeline-metadata.ts";

/**
 * The file's Markdown; links to other memory files open them, `[name](entity:ent_…)` links open the
 * person or organisation they name (02 链接), and others stay plain text.
 */
export function MemoryMarkdown({
	file,
	document = false,
	onOpen,
	onEntry,
}: {
	file: MemoryFileContent;
	document?: boolean;
	onOpen: (path: string) => void;
	onEntry?: (id: string) => void;
}) {
	const reading = useReadingSource();
	const links = useContext(ProductLinkContext);
	const notice = useAppNotice();
	const { t } = useTranslation();
	const content = memoryBody(file.content);
	const heading = document && /^#[ \t]+([^\n]+)(?:\n|$)/u.exec(content);
	const body = heading && heading[1]?.trim() === file.title ? content.slice(heading[0].length).trimStart() : content;
	const markdown = file.path?.startsWith("/digests/day/") ? digestMarkdown(body) : body;
	const { renderSource } = markdownSources(markdown, true, (part) =>
		document && part.includes("[[") ? wikiLinks(part, file, onOpen) : part,
	);
	return (
		<div className="memory-file-body">
			<Markdown
				className="memory-markdown"
				options={{
					...messageMarkdownOptions,
					forceWrapper: true,
					forceBlock: true,
					overrides: { img: document ? DocumentImage : () => null },
					renderRule(next, node, renderChildren, state) {
						const source = !state.inAnchor && renderSource(node);
						if (source) return <span key={state.key}>{source}</span>;
						if (document && node.type === RuleType.text && !state.inAnchor && node.text.includes("[[")) {
							return <span key={state.key}>{wikiLinks(node.text, file, onOpen)}</span>;
						}
						if (node.type === RuleType.paragraph && file.title)
							return (
								<p key={state.key} ref={reading(file.title, plainText(node.children))}>
									{renderChildren(node.children, state)}
								</p>
							);
						if (node.type === RuleType.link && node.target) {
							const entry = /^#memory-entry-([^\s]+)$/u.exec(node.target)?.[1];
							if (entry && onEntry)
								return (
									<a
										key={state.key}
										href={node.target}
										onClick={(event) => {
											event.preventDefault();
											onEntry(entry);
										}}
									>
										{renderChildren(node.children, state)}
									</a>
								);
							if (!entry && node.target.startsWith("#")) {
								const fragment = node.target.slice(1);
								return (
									<a
										key={state.key}
										href={node.target}
										onClick={(event) => {
											event.preventDefault();
											const fileRoot = event.currentTarget.closest(".memory-file-body");
											if (!fileRoot || !focusFragment(fileRoot, fragment))
												notice({ key: "file-anchor", tone: "warning", text: t("chat.quoteUnavailable") });
										}}
									>
										{renderChildren(node.children, state)}
									</a>
								);
							}
							if (!isSiteRecordingLink(node.target) && links?.resolve(node.target))
								return (
									<span className="message-content" key={state.key}>
										<ProductReference href={node.target} label={plainText(node.children) || node.target} />
									</span>
								);
							const entityId = entityIdOf(node.target);
							if (entityId) return <EntityLink key={state.key} id={entityId} text={plainText(node.children)} />;
							if (isSiteRecordingLink(node.target)) {
								const label = plainText(node.children);
								return label && label !== node.target ? (
									<RecordingReference key={state.key} href={node.target} label={label} />
								) : (
									<span key={state.key}>{renderChildren(node.children, state)}</span>
								);
							}
						}
						if (node.type !== RuleType.link || !node.target || /^(https?:|mailto:|#)/i.test(node.target)) return next();
						const linked = resolveFileLink(file, node.target);
						return linked ? (
							<button key={state.key} type="button" className="memory-markdown-link" onClick={() => onOpen(linked)}>
								{renderChildren(node.children, state)}
							</button>
						) : (
							<span key={state.key}>{renderChildren(node.children, state)}</span>
						);
					},
				}}
			>
				{markdown}
			</Markdown>
		</div>
	);
}

/** The standard entity-file header. Notes that merely begin with a horizontal rule have none. */
export function entityFileHeader(content: string) {
	const head = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content);
	const id = head?.[1] && /^id:\s*(ent_[0-9A-HJKMNP-TV-Z]{26})\s*$/mu.exec(head[1])?.[1];
	return head && id ? { id, length: head[0].length } : null;
}

/**
 * What a file body shows. A leading YAML head is metadata Obsidian keeps, not body text (02 页首元数据):
 * it is not drawn, so a page that gained its `id:` reads as its own words. The opaque contact marker is
 * bookkeeping for the server and is not drawn either. Everything else is the body as written, and the
 * reach block and material index the server adds at read time are Markdown like the rest.
 */
export function memoryBody(content: string): string {
	const body = content.slice(entityFileHeader(content)?.length ?? 0).replace(/\r\n/gu, "\n");
	return body
		.split("\n")
		.filter((line) => !/^<!--\s*contact-member:\s*[A-Za-z0-9_-]+\s*-->$/u.test(line.trim()))
		.join("\n")
		.trim();
}

/** The words a link shows, for a renderer that draws its own node rather than the link's children. */
function plainText(nodes: readonly MarkdownToJSX.ASTNode[] | undefined): string {
	return (nodes ?? [])
		.map((node) => {
			if (node.type === RuleType.text) return node.text;
			const children =
				"children" in node && Array.isArray(node.children) ? (node.children as MarkdownToJSX.ASTNode[]) : [];
			return plainText(children);
		})
		.join("")
		.trim();
}

function resolveFileLink(file: MemoryFileContent, href: string): string | undefined {
	const origin = "https://memory.invalid";
	try {
		const base = (file.linkBasePath ?? file.path).split("/").map(encodeURIComponent).join("/");
		const target = new URL(href, `${origin}${base}`);
		if (target.origin !== origin) return undefined;
		const path = decodeURIComponent(target.pathname);
		return file.links.includes(path) ? path : undefined;
	} catch {
		return undefined;
	}
}

/** Present quoted speech consistently without rewriting the underlying journal. */
function digestMarkdown(content: string) {
	return content
		.replace(/^---\n[\s\S]*?\n---\n/u, "")
		.replace(/^(#{1,6} +)[★⭐]\ufe0f? */gmu, "$1")
		.replace(/(?:^>[^\n]*(?:\n|$))+/gmu, (block) => {
			const text = quoteText(block.replace(/^>[ \t]?/gmu, ""));
			return `> ${text.replaceAll("\n", "\n> ")}\n`;
		});
}

/** Only embedded raster bytes travel with a note. Never fetch a path or URL on the author's behalf. */
function DocumentImage({ src, alt }: { src?: string; alt?: string }) {
	const { t } = useTranslation();
	const [failed, setFailed] = useState<string>();
	if (src && failed !== src && /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/]+=*$/iu.test(src)) {
		return (
			<img
				alt={alt ?? ""}
				src={src}
				loading="lazy"
				className="max-w-full rounded-[var(--radius-control-sm)]"
				onError={() => setFailed(src)}
			/>
		);
	}
	const error = t("chat.attachmentFailed");
	return (
		<span
			className="inline-flex max-w-full items-center gap-[var(--spacing-2)] rounded-[var(--radius-control-sm)] bg-[var(--color-bg-hover)] px-[var(--spacing-3)] py-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]"
			title={error}
		>
			<ImageOff size={16} className="shrink-0" aria-label={error} />
			{alt || error}
		</span>
	);
}

/** Match the exact file relative to the original directory, using only paths returned by the server. */
function wikiLinks(text: string, file: MemoryFileContent, onOpen: (path: string) => void) {
	const children = [];
	let start = 0;
	for (const match of text.matchAll(/(?<!!)\[\[([^\]\r\n|]+)(?:\|([^\]\r\n]*))?\]\]/gu)) {
		const target = match[1]?.split("#")[0]?.trim();
		if (!target || target.includes("\\") || target.startsWith("//") || /^[a-z][a-z0-9+.-]*:/iu.test(target)) continue;
		const href = target.split("/").map(encodeURIComponent).join("/");
		const path = resolveFileLink(file, href) ?? resolveFileLink(file, `${href}.md`);
		if (!path) continue;
		children.push(
			text.slice(start, match.index),
			<button key={match.index} type="button" className="memory-markdown-link" onClick={() => onOpen(path)}>
				{match[2]?.trim() || match[1]}
			</button>,
		);
		start = match.index + match[0].length;
	}
	return [...children, text.slice(start)];
}

// Scope anchors to the current reader. Another open note can contain the same heading.
function focusFragment(root: Element, fragment: string) {
	let value: string;
	try {
		value = decodeURIComponent(fragment);
	} catch {
		return false;
	}
	const text = value.startsWith(":~:text=") ? value.slice(8).trim() : "";
	if (!value || (value.startsWith(":~:text=") && !text)) return false;
	const nodes = [
		...root.querySelectorAll<HTMLElement>(
			text ? "p,li:not(:has(p)),blockquote:not(:has(p))" : "[id],h1,h2,h3,h4,h5,h6",
		),
	];
	const matches = nodes.filter((el) =>
		text ? el.textContent?.includes(text) : el.id === value || el.textContent?.trim() === value,
	);
	const target = matches[0];
	if (!target || matches.length !== 1) return false;
	const content = target.textContent ?? "";
	const start = text ? content.indexOf(text) : 0;
	if (text && content.indexOf(text, start + 1) !== -1) return false;
	const range = document.createRange();
	range.selectNodeContents(target);
	if (text) {
		const end = start + text.length;
		const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
		let index = 0;
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const next = index + (node.nodeValue?.length ?? 0);
			if (index <= start && next > start) range.setStart(node, start - index);
			if (next >= end) {
				range.setEnd(node, end - index);
				break;
			}
			index = next;
		}
	}
	target.tabIndex = -1;
	target.focus({ preventScroll: true });
	target.scrollIntoView({ block: "center" });
	document.getSelection()?.removeAllRanges();
	document.getSelection()?.addRange(range);
	return true;
}
