import { parseMessage } from "@yonder/chat-presentation";
import { type MarkdownToJSX, RuleType } from "markdown-to-jsx/react";
import { Fragment, type ReactNode } from "react";
import { sourceTarget } from "../lib/source-target.ts";
import { SourceTag } from "./source-tag.tsx";

export function sourceReference(href: string, label?: string, interactive = true) {
	const target = sourceTarget(href);
	if (!target) return null;
	const title = label?.trim();
	const safe = title && !/:\/\/|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|^[\w-]{24,}$/iu.test(title);
	return <SourceTag origin={target.origin} label={safe ? title : ""} {...(interactive ? { href } : {})} />;
}

// Skip code, images and whole unrelated links. Never recognize a valid prefix of another URL.
const token =
	/`[^`]*`|!?\[([^[\]\n]*)\]\(\s*([^\s)]+)\s*\)|(?<![\w:/?&#=])((?:codex|https):\/\/[^\s，。！？；、）】》”’」』)\]>`]+)/gu;

export function inlineSourceReferences(
	text: string,
	interactive = true,
	renderText: (part: string) => ReactNode = (part) => part,
) {
	if (!text.includes("://")) return null;
	const fragments: ReactNode[] = [];
	let start = 0;
	for (const match of text.matchAll(token)) {
		const [whole, label, link, raw] = match;
		const href = link ?? raw?.replace(/[.,!;]$/u, "");
		if (!href || whole.startsWith("!")) continue;
		const reference = sourceReference(href, label, interactive);
		if (!reference) continue;
		fragments.push(
			<Fragment key={match.index}>
				{match.index > start && renderText(text.slice(start, match.index))}
				{reference}
			</Fragment>,
		);
		start = match.index + (raw ? href.length : whole.length);
	}
	if (!fragments.length) return null;
	if (start < text.length) fragments.push(<Fragment key={start}>{renderText(text.slice(start))}</Fragment>);
	return fragments;
}

export function markdownSources(body: string, interactive = true, renderText?: (part: string) => ReactNode) {
	let explicit: Set<string> | undefined;
	function isAutoLink(node: MarkdownToJSX.ASTNode) {
		explicit ??= collectExplicitLinks(body);
		return !explicit.has(JSON.stringify(node));
	}

	// markdown-to-jsx does not always set inAnchor while rendering a link's label.
	const labels = new WeakSet<MarkdownToJSX.ASTNode>();
	function renderSource(node: MarkdownToJSX.ASTNode) {
		if ((labels.has(node) || node.type === RuleType.link) && "children" in node && Array.isArray(node.children)) {
			for (const child of node.children) labels.add(child);
		}
		if (labels.has(node)) return null;
		if (node.type === RuleType.text) return inlineSourceReferences(node.text, interactive, renderText);
		if (node.type !== RuleType.link || !node.target) return null;
		const label =
			node.children.length === 1 && node.children[0]?.type === RuleType.text ? node.children[0].text : undefined;
		const reference = sourceReference(node.target, label, interactive);
		if (reference) return reference;
		if (label === node.target && /^https:\/\/(?:chatgpt\.com|claude\.ai)\//u.test(label)) {
			// Automatic links can consume the following punctuation and Chinese text.
			const parts = inlineSourceReferences(label, interactive);
			if (parts && isAutoLink(node)) return parts;
		}
		return null;
	}
	return { renderSource, isAutoLink };
}

/** The parser gives automatic and explicit links the same node shape. */
function collectExplicitLinks(body: string): Set<string> {
	const links = new Set<string>();
	function visit(value: unknown): void {
		if (Array.isArray(value)) {
			for (const child of value) visit(child);
		} else if (value && typeof value === "object") {
			if ("type" in value && value.type === RuleType.link) links.add(JSON.stringify(value));
			for (const child of Object.values(value)) visit(child);
		}
	}
	visit(parseMessage(body, { disableAutoLink: true }));
	return links;
}
