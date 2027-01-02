import type { Message, SystemEvent } from "@yonder/protocol";
import { questionAnswerText } from "./question-cards.ts";
import { runSources } from "./run-sources.ts";

/** The fields a cached or queued row adds to a protocol message, as far as drawing one depends on them. */
type Row = Message & { sendFailed?: boolean | undefined };

/** An opaque, safe card reference. Authorization still happens in the card API. */
export function isAgentCardId(id: unknown): id is string {
	return typeof id === "string" && /^[a-z\d_-]{1,128}$/iu.test(id);
}

/**
 * What one surface can draw for a row, and the single rule for rows it draws nothing for.
 *
 * A time divider and a sender run are decided from the rows around them, so a row that draws nothing
 * must not be counted: it would leave a divider over a gap, or a run with nothing in it. The chat and
 * the mini program group their rows with `groupMessages` and draw them with their own entry, so the
 * rule lives here, once, and both the grouping and the entry ask it. A change to what an entry draws
 * for a row belongs here as well.
 *
 * The sentence of a system event depends on the reader's language, so the surface supplies it. An
 * event this build does not know yet — the server can start sending one before the client learns it —
 * has no sentence, draws nothing rather than a blank line, and must not leave a divider either.
 */
export type RowRendering = {
	/** The mini program lacks Web's contact, import and task notice rows. */
	miniProgram?: boolean;
	/** The words a system row shows in this reader's language; empty when the event has no wording. */
	systemText?: ((event: SystemEvent) => string | undefined) | undefined;
	/** The surface draws an owner-only Agent card. */
	agentCards?: boolean | undefined;
	/** A recording note can be opened from this surface. */
	recordingNotes?: boolean | undefined;
	/** A task session can be opened from this surface. */
	taskSessions?: boolean | undefined;
	/** Grouping detail: an import's head card starts a run of its own. */
	connectorIntakeOwnerLayout?: boolean | undefined;
	/** Grouping detail: a recording note can use the owner's side even when stored under the Bot. */
	recordingNoteOwnerLayout?: boolean | undefined;
};

/** Why a surface draws nothing for this row, or null when it draws something. */
export function emptyRowReason(message: Row, rendering: RowRendering = {}): "no-system-sentence" | "no-content" | null {
	// Older cached pages may contain a Bot connector event stored as text. A person's nonce is arbitrary.
	if (message.senderKind === "bot" && message.clientNonce?.startsWith("connector:")) return "no-content";
	// A recalled row draws its own line, whatever it used to say.
	if (message.recalled) return null;
	if (message.type === "system") {
		// A surface that supplies no wording cannot judge a system row, so it keeps it.
		if (!rendering.systemText) return null;
		if (!message.system) return "no-system-sentence";
		return rendering.systemText(message.system) ? null : "no-system-sentence";
	}
	return drawsNothing(message, rendering) ? "no-content" : null;
}

/** Keep the wire reply for continuation. Its visible card owns the answer in this timeline only. */
export function questionReceipts(items: readonly Row[], rendering: RowRendering) {
	const cards = new Map<string, Message>();
	for (const item of items) {
		if (item.recalled) continue;
		const card = item.questionCard;
		if (
			card?.answerMessageId &&
			card.state === "answered" &&
			!card.setting &&
			item.senderKind === "bot" &&
			!emptyRowReason(item, rendering) &&
			card.answers?.length &&
			card.answers.every((answer) => {
				const prompt = card.questions.find((question) => question.id === answer.questionId);
				return prompt && questionAnswerText(prompt, answer).trim();
			})
		)
			cards.set(card.answerMessageId, item);

		// A later quote needs a jump target. Model recovery and task links can live on the prompt.
		if (!cards.size) continue;
		if (item.replyToId) cards.delete(item.replyToId);
		const run = item.run;
		if (
			run &&
			cards.has(run.userMessageId) &&
			(run.failureReason === "waiting_model" ||
				run.failureReason === "model_unavailable" ||
				run.activity?.some(({ ref }) => ref?.kind === "item"))
		)
			cards.delete(run.userMessageId);
	}
	return cards;
}

export function isCardAnswer(message: Row, cards: ReadonlyMap<string, Message>, rendering: RowRendering) {
	if (!message.questionReply) return false;
	const card = cards.get(message.id);
	return (
		card !== undefined &&
		message.senderKind === "person" &&
		message.type === "text" &&
		message.replyToId === card.id &&
		message.conversationId === card.conversationId &&
		!message.editedAt &&
		!message.recalled &&
		!message.inRecording &&
		!message.run &&
		drawsNothing({ ...message, body: null }, rendering)
	);
}

/**
 * Every way a row shows something, in the order the entry draws them: words, files, a card, a notice,
 * a reaction, its sources. A Bot reply that is still forming draws no bubble of its own — the chat
 * shows its waiting dots separately — and a failed one draws its reason, not its body.
 */
function drawsNothing(message: Row, rendering: RowRendering): boolean {
	if (message.body?.trim()) return false;
	if (message.attachments.length) return false;
	if (message.reaction) return false;
	if (message.outwardRequest || message.friendRequestId || message.connectorRequestId) return false;
	if (message.questionCard || message.options?.length) return false;
	if (message.scheduleNotice || message.sendFailed) return false;
	if (
		!rendering.miniProgram &&
		(message.outwardDraft || message.memberCard || message.connectorIntake || message.taskNotice || message.burstNotice)
	)
		return false;
	if (message.senderKind === "bot" && rendering.agentCards && isAgentCardId(message.cardId)) return false;
	if (message.meeting && rendering.recordingNotes) return false;
	if (message.taskSession && rendering.taskSessions) return false;
	if (message.run?.status === "failed") return false;
	if (runSources(message.run).length) return false;
	// A reply from a person that is still arriving shows its waiting line inside the bubble.
	if (message.streaming && message.senderKind !== "bot") return false;
	return true;
}
