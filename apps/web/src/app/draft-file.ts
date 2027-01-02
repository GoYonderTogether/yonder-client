import { ATTACHMENT_MAX_BYTES } from "@yonder/api-client";
import type { Attachment } from "@yonder/protocol";
import type { OutgoingFile } from "@yonder/ui-data";
import { pickedSource } from "../lib/chat-file-picker.ts";
import { canPrepareLargeImage, isImageFile, type PreparedImage, prepareImage } from "../lib/prepare-image.ts";
import { AttachmentTooLargeError } from "./draft-send-error.ts";

export interface DraftFile {
	id: string;
	sourceToken?: string | undefined;
	name: string;
	mimeType: string;
	blob: Blob;
	status: "ready" | "preparing" | "uploading" | "failed";
	uploaded?: Attachment;
	uploadedNonce?: string;
	optimized?: PreparedImage | undefined;
	imagePrepared?: boolean;
	imageError?: boolean;
	sendOriginal?: boolean;
	localCopyOnly?: boolean;
	/** Null while a recorded message for a Bot still needs transcription. */
	voiceTranscript?: string | null;
}

export const CHAT_ATTACHMENT_MAX_BYTES = ATTACHMENT_MAX_BYTES;
export const CHAT_ATTACHMENT_LIMIT = 10;
/** Pasting plain text at or above this length automatically attaches it as a `.txt` file. */
export const LONG_PASTE_FILE_THRESHOLD = 600;
/** Pasting plain text with at least this many lines also attaches it as a `.txt` file. */
export const LONG_PASTE_LINE_THRESHOLD = 15;
/** Matches the backend message body limit so long drafts convert to an attachment instead of failing with 400. */
export const MAX_MESSAGE_TEXT_LENGTH = 64_000;

export function shouldConvertPasteToFile(text: string): boolean {
	return text.length >= LONG_PASTE_FILE_THRESHOLD || text.split(/\r?\n/).length >= LONG_PASTE_LINE_THRESHOLD;
}

const PASTED_TEXT_FILE_NAME = /^pasted-text-\d{8}-\d{6}\.txt$/;

export function createPastedTextFile(text: string, now = new Date()): File {
	const stamp = now
		.toISOString()
		.replace(/[-:]/g, "")
		.replace(/\.\d+Z$/, "")
		.replace("T", "-");
	return new File([text], `pasted-text-${stamp}.txt`, { type: "text/plain" });
}

export function isPastedTextFile(file: { name: string; mimeType?: string; type?: string }): boolean {
	const mime = file.mimeType ?? file.type ?? "";
	return mime === "text/plain" && PASTED_TEXT_FILE_NAME.test(file.name);
}

export function canAttachFile(file: File, sendOriginal = false) {
	return (
		file.size <= CHAT_ATTACHMENT_MAX_BYTES || (!sendOriginal && canPrepareLargeImage(file.name, file.type, file.size))
	);
}

export function draftFile(file: File, voiceTranscript?: string | null): DraftFile {
	return {
		id: crypto.randomUUID(),
		sourceToken: pickedSource(file),
		name: file.name,
		mimeType: file.type,
		blob: file,
		status: isImageFile(file.name, file.type) ? "preparing" : "ready",
		...(voiceTranscript !== undefined ? { voiceTranscript } : {}),
	};
}

export function selectedDraftFile(file: DraftFile) {
	if (file.optimized && !file.sendOriginal) return { ...file.optimized, original: false };
	return { blob: file.blob, name: file.name, mimeType: file.mimeType, nonce: file.id, original: true };
}

export function outgoingFile(file: DraftFile): OutgoingFile {
	const { blob, name, mimeType, nonce } = selectedDraftFile(file);
	const image = isImageFile(name, mimeType);
	const kind = image ? "image" : mimeType.startsWith("audio/") ? "audio" : "file";
	return {
		blob,
		name,
		mimeType,
		nonce,
		kind,
		...(file.sourceToken ? { sourceToken: file.sourceToken } : {}),
		optimize: image && !file.sendOriginal && !file.imagePrepared && !file.optimized,
	};
}

export async function prepareOutgoingFile(file: OutgoingFile): Promise<OutgoingFile> {
	const variant = file.optimize
		? await prepareImage(file.blob, file.name, CHAT_ATTACHMENT_MAX_BYTES).catch(() => undefined)
		: undefined;
	const selected = variant
		? { ...file, blob: variant.blob, name: variant.name, mimeType: variant.mimeType, nonce: variant.nonce }
		: file;
	if (selected.blob.size > CHAT_ATTACHMENT_MAX_BYTES) throw new AttachmentTooLargeError();
	return file.optimize ? { ...selected, optimize: false } : selected;
}
