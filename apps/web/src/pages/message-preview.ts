import { displayBody } from "@yonder/chat-model";
import { parseMessage } from "@yonder/chat-presentation";
import type { Conversation } from "@yonder/protocol";
import { type MarkdownToJSX, parser, RuleType } from "markdown-to-jsx";
import { systemEventText, type Translate } from "../features/members/index.ts";

/**
 * A group lifecycle message stores an event, not a sentence, so the conversation row builds its
 * words here in the reader's language (19 3.3); every other last message keeps the ordinary preview.
 */
export function rowPreview(conversation: Conversation, t: Translate): string | undefined {
	const last = conversation.lastMessage;
	if (!last) return undefined;
	if (conversation.kind === "system") return t("friendRequests.title");
	if (last.type === "system" && last.system) return systemEventText(last.system, t) || undefined;
	if (last.delegatedByBot)
		return [t("messages.delegated"), messagePreview(displayBody(last) ?? "")].filter(Boolean).join(" · ");
	if (last.recordingNote) return t("meetingRecorder.listPreview");
	if (last.voice) return t("chat.voiceMessage");
	if (last.senderKind === "bot" && last.body?.trim() && last.briefSummary?.trim()) return last.briefSummary.trim();
	return last.body ? messagePreview(last.body) : undefined;
}

/** Keep the conversation row plain text, including when a message contains links. */
export function messagePreview(body: string): string {
	return normalize(text(parseMessage(body)));
}

/** Document snippets omit the top heading and discard raw HTML rather than rendering it. */
export function documentPreview(body: string): string {
	const nodes = parser(body);
	if (nodes[0]?.type === RuleType.heading && nodes[0].level === 1) nodes.shift();
	const characters = Array.from(normalize(text(nodes)));
	return characters.length > 180 ? `${characters.slice(0, 180).join("").trimEnd()}…` : characters.join("");
}

/** For explicit text export, omit link destinations and keep block boundaries. */
export function sharedPlainText(body: string) {
	return text(parseMessage(body), undefined, undefined, "\n").trim();
}
function normalize(value: string): string {
	return value.replace(/\s+/g, " ").trim();
}

export function searchDocument(body: string) {
	const nodes = parseMessage(body);
	const offsets = new Map<MarkdownToJSX.ASTNode, number>();
	const urls: string[] = [];
	const value = text(nodes, offsets, urls);
	return { nodes, offsets, urls, value };
}

function text(
	nodes: MarkdownToJSX.ASTNode[],
	offsets?: Map<MarkdownToJSX.ASTNode, number>,
	urls?: string[],
	separator = " ",
): string {
	let value = "";
	function visit(items: MarkdownToJSX.ASTNode[]) {
		for (const node of items) {
			switch (node.type) {
				case RuleType.codeBlock:
				case RuleType.codeInline:
				case RuleType.text:
				case RuleType.footnoteReference:
					offsets?.set(node, value.length);
					value += node.text;
					if (node.type === RuleType.codeBlock) value += separator;
					break;
				case RuleType.link:
					if (urls && node.target && /^https?:\/\//i.test(node.target) && URL.canParse(node.target)) {
						urls.push(node.target);
						// Bare URLs have their own link result. Named links remain searchable by their printed label.
						if (
							node.children.length === 1 &&
							node.children[0]?.type === RuleType.text &&
							node.children[0].text === node.target
						) {
							value += separator;
							break;
						}
					}
					visit(node.children);
					break;
				case RuleType.textFormatted:
					visit(node.children);
					break;
				case RuleType.paragraph:
				case RuleType.heading:
				case RuleType.blockQuote:
					visit(node.children);
					value += separator;
					break;
				case RuleType.orderedList:
				case RuleType.unorderedList:
					for (const item of node.items) {
						visit(item);
						value += separator;
					}
					break;
				case RuleType.table:
					for (const cell of [...node.header, ...node.cells.flat()]) {
						visit(cell);
						value += separator;
					}
					break;
				case RuleType.breakLine:
				case RuleType.breakThematic:
					value += separator;
			}
		}
	}
	visit(nodes);
	return value;
}
