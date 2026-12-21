import { messageMarkdownOptions } from "@yonder/chat-presentation";
import type { MemoryFileContent } from "@yonder/protocol";
import Markdown, { type MarkdownToJSX, RuleType } from "markdown-to-jsx";
import { useReadingSource } from "../../app/reading-source.tsx";
import { isSiteRecordingLink, RecordingReference } from "../recording-reference.tsx";
import { EntityLink, entityIdOf } from "./memory-entity-link.tsx";
import { quoteText } from "./timeline/timeline-metadata.ts";

/**
 * The file's Markdown; links to other memory files open them, `[name](entity:ent_…)` links open the
 * person or organisation they name (02 链接), and others stay plain text.
 */
export function MemoryMarkdown({
	file,
	onOpen,
	onEntry,
}: {
	file: MemoryFileContent;
	onOpen: (path: string) => void;
	onEntry?: (id: string) => void;
}) {
	const reading = useReadingSource();
	const body = memoryBody(file.content);
	const digest = file.path?.startsWith("/digests/day/");
	return (
		<div className="memory-file-body">
			<Markdown
				className="memory-markdown"
				options={{
					...messageMarkdownOptions,
					forceWrapper: true,
					forceBlock: true,
					overrides: { img: () => null },
					renderRule(next, node, renderChildren, state) {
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
				{digest ? digestMarkdown(body) : body}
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
