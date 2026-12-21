/** Keep inline formatting on the selected words, and apply block formatting to whole lines. */
export function formatSelection(value: string, from: number, to: number, mark: "**" | "## " | "- " | "> ") {
	if (mark === "**") {
		const remove = from >= 2 && value.slice(from - 2, from) === mark && value.slice(to, to + 2) === mark;
		const offset = remove ? -2 : 2;
		const selected = value.slice(from, to);
		return {
			from: remove ? from - 2 : from,
			to: remove ? to + 2 : to,
			text: remove ? selected : mark + selected + mark,
			start: from + offset,
			end: to + offset,
		};
	}
	const start = value.slice(0, from).lastIndexOf("\n") + 1;
	const boundary = to > from && value[to - 1] === "\n" ? to - 1 : to;
	const newline = value.indexOf("\n", boundary);
	const end = newline === -1 ? value.length : newline;
	const lines = value.slice(start, end).split("\n");
	const remove = lines.every((line) => line.startsWith(mark));
	const text = lines.map((line) => (remove ? line.slice(mark.length) : mark + line)).join("\n");
	const caret = Math.max(start, from + (remove ? -mark.length : mark.length));
	return {
		from: start,
		to: end,
		text,
		start: from === to ? caret : start,
		end: from === to ? caret : start + text.length,
	};
}
