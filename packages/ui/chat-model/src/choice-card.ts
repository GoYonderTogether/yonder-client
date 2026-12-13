import type { AgentCard } from "@yonder/protocol";

/** Labels are presentation only. An answer always targets the server's action ID. */
export function choiceCardView(card: AgentCard, canAct: boolean) {
	if ((card.kind !== "confirm" && card.kind !== "question") || card.body?.type !== "choices") return null;
	const { options, selected } = card.body;
	const selectedLabel = selected && options.find(({ id }) => id === selected)?.label;
	const status = card.state !== "open" && !selected ? card.state : undefined;
	const open = card.state === "open" && selected === undefined && canAct;
	return {
		question: card.title,
		summary: card.summary,
		preview: card.preview?.kind === "markdown" ? card.preview.text : undefined,
		result: card.result === selectedLabel ? card.failure : (card.result ?? card.failure),
		status,
		options: status ? [] : options,
		selected: selected ?? null,
		open,
		canChoose: (id: string) => open && options.some((option) => option.id === id),
	};
}
