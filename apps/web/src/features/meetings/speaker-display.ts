import type { MeetingTranscriptSentence, MeetingTranscriptSpeaker } from "@yonder/protocol";

type Speech = { text: string; timing?: { speaker?: MeetingTranscriptSpeaker; startMs: number; endMs: number } };

export type SpeakerDisplay = (speaker: MeetingTranscriptSpeaker) => "number" | "scoped" | "quiet";

// Only the badge changes. Keep the sentence, its original speaker and all correction targets.
export function speakerDisplay(
	turns: readonly (Speech | MeetingTranscriptSentence)[],
	notes: readonly { text: string }[] = [],
): SpeakerDisplay {
	const batches = new Set<string>();
	const withSpeech = new Set<string>();
	const audible = new Set<string>();
	const corrected = new Set<string>();
	for (const note of notes) {
		// Correction receipts identify the chosen number but do not specify a batch.
		const number = /^\[\d+:\d\d(?::\d\d)?\] (?:说话人 \d+|归属待确认) → 说话人 (\d+) · /u.exec(note.text)?.[1];
		if (number) corrected.add(number);
	}
	for (const turn of turns) {
		const timing = "startMs" in turn ? turn : turn.timing;
		if (!timing?.speaker) continue;
		const { speaker, startMs, endMs } = timing;
		batches.add(speaker.batch);
		if (
			startMs !== null &&
			endMs !== null &&
			endMs > startMs &&
			endMs - startMs <= 1800 &&
			/^[哦噢呃额啊][。.…]*$/u.test(turn.text.trim())
		)
			continue;
		withSpeech.add(speaker.batch);
		audible.add(`${speaker.batch}:${speaker.number}`);
	}
	return ({ batch, number }) => {
		if (withSpeech.has(batch) && !audible.has(`${batch}:${number}`) && !corrected.has(number)) return "quiet";
		return batches.size > 1 ? "scoped" : "number";
	};
}
