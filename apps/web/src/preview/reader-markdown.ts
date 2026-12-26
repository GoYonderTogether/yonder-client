import { compiler, RuleType } from "markdown-to-jsx/markdown";

// Only normalize mixed HTML/Markdown documents. The parser distinguishes raw tags from
// literal examples in backticks and fences. MessageContent still disables all raw HTML.
export function readerMarkdown(body: string) {
	if (
		!/<!--|<\/?(?:div|picture|source|img|br|p|a|span|h[1-6]|details|summary|script|style|iframe|video|audio|svg|object|embed|kbd|center)(?:[\s/>])/i.test(
			body,
		)
	)
		return body;
	return compiler(body, {
		renderRule(next, node, children) {
			if (node.type === RuleType.htmlComment || node.type === RuleType.htmlSelfClosing) return "";
			if (node.type !== RuleType.htmlBlock) return next();
			const tag = node.tag.toLowerCase();
			if (tag === "br") return "  \n";
			if (/^(?:picture|source|img|script|style|iframe|video|audio|svg|object|embed|noscript|template|head)$/.test(tag))
				return "";
			const content = children(node.children ?? []);
			if (/^h[1-6]$/.test(tag)) return `\n\n${"#".repeat(Number(tag[1]))} ${content}\n\n`;
			return /^(?:div|p|section|summary|details|center)$/.test(tag) ? `\n\n${content}\n\n` : content;
		},
	});
}
