import type { ItemSummary } from "@yonder/protocol";

const sentences =
	typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "sentence" }) : null;

// Keep the whole statement or omit it. Cutting a qualification can reverse the meaning.
export function taskStatement(value: unknown, title: string): string | null {
	if (typeof value !== "string") return null;
	const text = value.replace(/\*\*([^*]+)\*\*/g, "$1").trim();
	if (!text || text === title.trim() || Array.from(text).length > 80) return null;
	if (
		/^[#>*+-]|^\d+[.)]\s|[\n\r`{}[\]<>|=_]|\w+\(|:\/\/|^\w+:|(?:^|\s)(?:--\w|~?\/|[A-Za-z]:\\)|[：:,，…]$/u.test(text)
	)
		return null;
	if (!/\p{L}/u.test(text)) return null;
	if (sentences ? Array.from(sentences.segment(text)).length > 2 : /[。！？.!?].*[。！？.!?].+/.test(text)) return null;
	return text;
}

function conclusion(result: string, title: string): string | null {
	// A multi-paragraph report needs an explicit summary. Never promote its opening paragraph.
	const text = result.trim();
	if (!text.includes("\n")) return taskStatement(text, title);
	if (/```|~~~/.test(text)) return null;
	const summaries = text.matchAll(
		/^(?:#{1,6} )?(?:\*\*)?(?:结论|摘要|总结|summary|conclusion)(?:\*\*)?[：:](?:\*\*)?[ \t]*(.+)$/gim,
	);
	const [summary, other] = summaries;
	return other ? null : taskStatement(summary?.[1], title);
}

export function taskBrief(item: ItemSummary): string | null {
	if (item.source !== "subtask" && item.source !== "schedule_run") return null;
	// Keep step labels with their timestamps in the timeline, even after completion.
	return item.state === "completed" && item.result ? conclusion(item.result, item.title) : null;
}
