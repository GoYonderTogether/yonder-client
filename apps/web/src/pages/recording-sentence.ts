import { type MeetingRecord, type MeetingTranscriptSentence, parseMeetingTranscript } from "@yonder/protocol";
import { recordingSentenceHash } from "../app/product-links.ts";

export function primarySentences(record: MeetingRecord) {
	return record.batches
		.filter((batch) => batch.state === "completed" && batch.text?.trim())
		.flatMap((batch) => parseMeetingTranscript(batch.text ?? ""));
}

/** Only legacy recordings without a transcript need the primary batches as a fallback. */
export function recordingSentences(record: MeetingRecord) {
	return record.transcript?.trim() ? parseMeetingTranscript(record.transcript) : primarySentences(record);
}

export function recordingSentence(sentences: MeetingTranscriptSentence[], startMs: number, version?: string) {
	const matches = sentences.filter(
		(sentence) => sentence.startMs === startMs && (!version || recordingSentenceHash(sentence.text) === version),
	);
	return matches.length === 1 ? matches[0] : undefined;
}

// Older transcript-only recordings have no primary batches. Device labels can indicate another track.
export function legacyPrimary(record: MeetingRecord, sentence: MeetingTranscriptSentence) {
	return !record.batches.length && !/^\[.*\] /u.test(sentence.text);
}
