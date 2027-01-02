import {
	type DeviceFileReference,
	deviceFileScheme,
	isHttpLink,
	linkedDeviceFileReference,
	plainDeviceFileReference,
	quotedDeviceFiles,
} from "@yonder/chat-model";
import { mapMessageText, messageMarkdownOptions, parseMessage } from "@yonder/chat-presentation";
import type { PersonTextReference } from "@yonder/protocol";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Link } from "lucide-react";
import Markdown, { astToJSX, type MarkdownToJSX, RuleType } from "markdown-to-jsx/react";
import {
	type ComponentProps,
	type ComponentType,
	cloneElement,
	Fragment,
	isValidElement,
	memo,
	type ReactNode,
} from "react";
import { productTarget } from "../app/product-links.ts";
import { EntityLink, entityIdOf } from "./memory/memory-entity-link.tsx";
import { MessageCodeBlock } from "./message-code-block.tsx";
import { ProductReference } from "./product-reference.tsx";
import { isSiteRecordingLink, parseRecordingLink } from "./recording-reference.tsx";
import { markdownSources } from "./source-reference.tsx";
import "./message-content.css";

const HEADING_OVERRIDE = { props: { className: "message-content-block message-content-heading" } };

function TableCell({ as: Cell, children, ...props }: ComponentProps<"td"> & { as: "th" | "td" }) {
	return (
		<Cell {...props} className="message-content-table-cell">
			<span>{children}</span>
		</Cell>
	);
}

function observeTableOverflow(table: HTMLTableElement | null) {
	if (!table) return;
	const inBotChat = table.closest("[data-main-bot-home] .message-bubble");
	const showEdges = () => {
		table.toggleAttribute("data-previous", table.scrollLeft > 1);
		table.toggleAttribute("data-more", table.scrollLeft + table.clientWidth < table.scrollWidth - 1);
	};
	const update = () => {
		if (table.scrollWidth > table.clientWidth) table.tabIndex = 0;
		else table.removeAttribute("tabindex");
		if (inBotChat) showEdges();
	};
	update();
	if (typeof ResizeObserver === "undefined") return;
	const observer = new ResizeObserver(update);
	observer.observe(table);
	// Streaming rows can widen the inner table without resizing the scrollport.
	if (table.tHead) observer.observe(table.tHead);
	if (inBotChat) table.addEventListener("scroll", showEdges);
	return () => {
		observer.disconnect();
		table.removeEventListener("scroll", showEdges);
	};
}

/** Raw HTML and images are not loaded from untrusted model output. */
export const MessageContent = memo(function MessageContent({
	body,
	enableReferences = false,
	sharedSources,
	fromPerson = false,
	streaming = false,
	DeviceFileLink,
	personReferences,
	sourceAction,
	renderCodeBlock,
	searchPreview,
}: {
	body: string;
	searchPreview?: {
		nodes: MarkdownToJSX.ASTNode[];
		highlight: (node: MarkdownToJSX.ASTNode, text: string) => ReactNode;
	};
	enableReferences?: boolean;
	sharedSources?: ReadonlyMap<string, { conversationId: string }> | undefined;
	fromPerson?: boolean;
	streaming?: boolean;
	DeviceFileLink?: ComponentType<{ reference: DeviceFileReference; label?: ReactNode }> | undefined;
	personReferences?: readonly PersonTextReference[] | undefined;
	sourceAction?: (source: string) => (() => void) | undefined;
	renderCodeBlock?: (language: string | undefined, text: string) => ReactNode;
}) {
	const devicePathNodes = new WeakMap<MarkdownToJSX.ASTNode, DeviceFileReference>();
	const personRefNodes = new WeakMap<MarkdownToJSX.ASTNode, PersonTextReference>();
	function pathNode(reference: DeviceFileReference): MarkdownToJSX.CodeInlineNode {
		const node = { type: RuleType.codeInline, text: reference.path } as const;
		devicePathNodes.set(node, reference);
		return node;
	}
	function personNode(reference: PersonTextReference, text: string): MarkdownToJSX.CodeInlineNode {
		const node = { type: RuleType.codeInline, text } as const;
		personRefNodes.set(node, reference);
		return node;
	}
	const options: MarkdownToJSX.Options = {
		...messageMarkdownOptions,
		forceWrapper: true,
		overrides: {
			img: () => null,
			pre: MessageCodeBlock,
			p: {
				props: {
					className: `message-content-block message-content-paragraph${fromPerson ? " whitespace-pre-wrap" : ""}`,
				},
			},
			h1: HEADING_OVERRIDE,
			h2: HEADING_OVERRIDE,
			h3: HEADING_OVERRIDE,
			h4: HEADING_OVERRIDE,
			h5: HEADING_OVERRIDE,
			h6: HEADING_OVERRIDE,
			a: { props: { className: "message-content-link" } },
			strong: { props: { className: "message-content-strong" } },
			em: { props: { className: "message-content-em" } },
			del: { props: { className: "message-content-del" } },
			s: { props: { className: "message-content-s" } },
			code: { props: { className: "message-content-inline-code" } },
			blockquote: { props: { className: "message-content-block message-content-blockquote" } },
			ul: { props: { className: "message-content-block message-content-list message-content-list-unordered" } },
			ol: { props: { className: "message-content-block message-content-list message-content-list-ordered" } },
			hr: { props: { className: "message-content-block message-content-rule" } },
			table: {
				props: {
					ref: observeTableOverflow,
					className:
						"message-content-block message-content-table-scroll scroll-focus-x data-[previous]:mask-l-from-[calc(100%_-_var(--spacing-4))] data-[more]:mask-r-from-[calc(100%_-_var(--spacing-4))]",
				},
			},
			th: { component: TableCell, props: { as: "th" } },
			td: { component: TableCell, props: { as: "td" } },
		},
	};
	const { renderSource, isAutoLink } = markdownSources(body, !sharedSources && !streaming && !searchPreview);
	options.renderRule = (next, node, renderChildren, state) => {
		const sourceTag = !state.inAnchor && renderSource(node);
		if (sourceTag) return <Fragment key={state.key}>{sourceTag}</Fragment>;
		if (searchPreview) {
			if (node.type === RuleType.text)
				return <Fragment key={state.key}>{searchPreview.highlight(node, node.text)}</Fragment>;
			if (node.type === RuleType.codeInline)
				return (
					<code key={state.key} className="message-content-inline-code">
						{searchPreview.highlight(node, node.text)}
					</code>
				);
			if (node.type === RuleType.codeBlock)
				return (
					<pre key={state.key} className="message-content-block message-code-scroll">
						<code>{searchPreview.highlight(node, node.text)}</code>
					</pre>
				);
		}
		// Pasted terminal separators like "=== Status ===" otherwise become a yellow Markdown highlight.
		if (fromPerson && node.type === RuleType.textFormatted && node.tag === "mark") {
			return <Fragment key={state.key}>=={renderChildren(node.children, state)}==</Fragment>;
		}
		const devicePath = devicePathNodes.get(node);
		if (DeviceFileLink && devicePath) return <DeviceFileLink key={state.key} reference={devicePath} />;
		const personRef = personRefNodes.get(node);
		if (personRef)
			return (
				<EntityLink key={state.key} id={personRef.entityId} text={personRef.quote} state={personRef.state} preferText />
			);
		if (node.type === RuleType.codeBlock && renderCodeBlock) {
			const block = renderCodeBlock(node.lang, node.text);
			if (block != null) return <Fragment key={state.key}>{block}</Fragment>;
		}
		if (node.type !== RuleType.link) return next();
		if (searchPreview)
			return (
				<span key={state.key} className="message-web-reference">
					<Link aria-hidden size={ICON_SIZE.sm} />
					<span className="min-w-0 truncate">{renderChildren(node.children, state)}</span>
				</span>
			);
		const target = node.target;
		if (!target) return next();
		if (/^file:/iu.test(target.trim())) {
			return <Fragment key={state.key}>{renderChildren(node.children, state)}</Fragment>;
		}
		if (target.startsWith(deviceFileScheme)) {
			const reference = DeviceFileLink && !streaming ? linkedDeviceFileReference(target) : undefined;
			const label = renderChildren(node.children, state);
			return DeviceFileLink && reference ? (
				<DeviceFileLink key={state.key} reference={reference} label={label} />
			) : (
				<Fragment key={state.key}>{label}</Fragment>
			);
		}
		const singleText =
			node.children.length === 1 && node.children[0]?.type === RuleType.text ? node.children[0].text : undefined;
		const entityId = entityIdOf(target);
		if (entityId) {
			if (!sharedSources && !streaming && !searchPreview) {
				return (
					<EntityLink
						key={state.key}
						id={entityId}
						text={singleText ?? ""}
						state="confirmed"
						preferText={Boolean(singleText?.trim())}
					/>
				);
			}
			return <span key={state.key}>{renderChildren(node.children, state)}</span>;
		}
		if (
			/^[a-z][a-z0-9+.-]*:/iu.test(target.trim().replace(/[\t\r\n]/gu, "")) &&
			!/^(?:https?:|mailto:|tel:)/iu.test(target)
		) {
			return <span key={state.key}>{renderChildren(node.children, state)}</span>;
		}
		const http = isHttpLink(target);
		if (singleText && target === `mailto:${singleText}` && /^[^\s@,?#]+@[^\s@,?#]+$/.test(singleText)) {
			const link = next();
			if (!isValidElement(link) || link.type !== "a") return link;
			const split = singleText.indexOf("@") + 1;
			return cloneElement(link, {}, singleText.slice(0, split), <wbr />, singleText.slice(split));
		}
		const product = productTarget(target);
		if (
			sharedSources &&
			(product || isSiteRecordingLink(target)) &&
			(!product?.message || sharedSources.get(product.message)?.conversationId !== product.conversation)
		) {
			return <span key={state.key}>{renderChildren(node.children, state)}</span>;
		}
		if (isSiteRecordingLink(target)) {
			if (!streaming && parseRecordingLink(target) && singleText?.trim() && singleText !== target) {
				return <ProductReference key={state.key} href={target} label={singleText} />;
			}
			return <span key={state.key}>{renderChildren(node.children, state)}</span>;
		}
		if (
			(enableReferences || product?.conversation) &&
			!streaming &&
			http &&
			singleText !== undefined &&
			singleText !== target &&
			URL.canParse(target)
		) {
			const url = new URL(target);
			if (!url.username && !url.password) return <ProductReference key={state.key} href={target} label={singleText} />;
		}
		const source = sourceAction ? target.match(/^#(batch-\d+|photo-[\w-]{1,128})$/u)?.[1] : undefined;
		if (source && sourceAction) {
			const action = sourceAction(source);
			const label = renderChildren(node.children, state);
			return action ? (
				<button key={state.key} type="button" className="message-content-link" onClick={action}>
					{label}
				</button>
			) : (
				<span key={state.key}>{label}</span>
			);
		}
		if (target.startsWith("/files/") && singleText !== undefined && !singleText.includes("/")) {
			const match = singleText.match(/^(.+)(\.[^.\s/]+)$/);
			if (match)
				return (
					<a
						key={state.key}
						href={target}
						className="message-file-link message-content-link"
						title={singleText}
						aria-label={singleText}
					>
						<span className="message-file-stem">{match[1]}</span>
						<span>{match[2]}</span>
					</a>
				);
		}
		if (http && singleText === target && target.includes("。") && isAutoLink(node)) {
			// ponytail: `。` can be part of a URL; explicit Markdown preserves it. A source-aware
			// parser could also distinguish identical explicit and bare links in the same message.
			const match = target.match(/^(https?:\/\/[a-z\d.-]+(?::\d+)?(?:[/?#][!-~]*)?)(。[\s\S]*)$/i);
			if (match)
				return (
					<Fragment key={state.key}>
						<a className="message-content-link" href={match[1]}>
							{match[1]}
						</a>
						{match[2]}
					</Fragment>
				);
		}
		return next();
	};
	if (searchPreview)
		return astToJSX(searchPreview.nodes, {
			...options,
			wrapperProps: { className: "message-content" } as NonNullable<MarkdownToJSX.Options["wrapperProps"]>,
		});
	const activePersonRefs =
		!sharedSources && !streaming && !searchPreview && personReferences?.length ? personReferences : undefined;
	const preserveLines = fromPerson && /\n[\n\r \t]/.test(body);
	if ((DeviceFileLink && !streaming) || activePersonRefs || preserveLines) {
		const parsed = parseMessage(body, options);
		let nodes = preserveLines ? restorePersonLines(body, parsed) : parsed;
		if (DeviceFileLink && !streaming)
			nodes = mapMessageText(nodes, (text, inlineCode) => {
				if (inlineCode) {
					const reference = plainDeviceFileReference(text);
					return [reference ? pathNode(reference) : { type: RuleType.codeInline, text }];
				}
				return deviceFilePathNodes(text, pathNode);
			});
		if (activePersonRefs) {
			const remaining = [...activePersonRefs].sort((a, b) => a.start - b.start || a.end - b.end);
			nodes = mapMessageText(nodes, (text, inlineCode) => {
				if (inlineCode || !remaining.length)
					return [inlineCode ? { type: RuleType.codeInline, text } : { type: RuleType.text, text }];
				return personRefTextNodes(text, remaining, personNode);
			});
		}
		return astToJSX(nodes, {
			...options,
			wrapperProps: { className: "message-content" } as NonNullable<MarkdownToJSX.Options["wrapperProps"]>,
		});
	}
	return (
		<Markdown className="message-content" options={options}>
			{body}
		</Markdown>
	);
});

// Markdown collapses blank lines into paragraph boundaries and strips indentation
// after soft breaks. Restore only when the source breaks match the paragraph AST.
function restorePersonLines(body: string, nodes: MarkdownToJSX.ASTNode[]): MarkdownToJSX.ASTNode[] {
	const breaks = body.trim().match(/(?:\r?\n[ \t]*)+/g);
	if (!breaks || !nodes.every((node) => node.type === RuleType.paragraph)) return nodes;
	const children: MarkdownToJSX.ASTNode[] = [];
	let index = 0;
	for (const paragraph of nodes) {
		if (children.length) children.push({ type: RuleType.text, text: breaks[index++] ?? "" });
		for (const child of paragraph.children) {
			if (child.type === RuleType.text) {
				children.push({ ...child, text: child.text.replace(/\r?\n[ \t]*/g, () => breaks[index++] ?? "") });
			} else if (child.type === RuleType.breakLine) {
				children.push({ type: RuleType.text, text: breaks[index++] ?? "" });
			} else {
				children.push(child);
			}
		}
	}
	return index === breaks.length ? [{ type: RuleType.paragraph, children }] : nodes;
}

function deviceFilePathNodes(
	text: string,
	pathNode: (reference: DeviceFileReference) => MarkdownToJSX.CodeInlineNode,
): MarkdownToJSX.ASTNode[] {
	const nodes: MarkdownToJSX.ASTNode[] = [];
	let offset = 0;
	for (const { index, length, reference } of quotedDeviceFiles(text)) {
		nodes.push({ type: RuleType.text, text: text.slice(offset, index) });
		nodes.push(pathNode(reference));
		offset = index + length;
	}
	nodes.push({ type: RuleType.text, text: text.slice(offset) });
	return nodes;
}

function personRefTextNodes(
	text: string,
	remaining: PersonTextReference[],
	makeNode: (reference: PersonTextReference, text: string) => MarkdownToJSX.CodeInlineNode,
): MarkdownToJSX.ASTNode[] {
	const nodes: MarkdownToJSX.ASTNode[] = [];
	let offset = 0;
	let refIdx = 0;
	while (refIdx < remaining.length && offset < text.length) {
		const ref = remaining[refIdx];
		if (!ref?.quote) {
			refIdx += 1;
			continue;
		}
		const found = text.indexOf(ref.quote, offset);
		if (found === -1) {
			refIdx += 1;
			continue;
		}
		if (found > offset) nodes.push({ type: RuleType.text, text: text.slice(offset, found) });
		nodes.push(makeNode(ref, ref.quote));
		offset = found + ref.quote.length;
		remaining.splice(refIdx, 1);
	}
	if (offset < text.length) nodes.push({ type: RuleType.text, text: text.slice(offset) });
	return nodes.length ? nodes : [{ type: RuleType.text, text }];
}
