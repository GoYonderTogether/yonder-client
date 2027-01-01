import type { Message } from "@yonder/protocol";
import { ownedRecord, stage } from "../hooks/attachment-queue.ts";
import type { OutboxRecord } from "../hooks/chat-outbox.ts";
import {
	attachmentSourceKey,
	chatCacheGeneration,
	outboxCacheKey,
	readChatCache,
	writeChatCache,
} from "../storage/chat-cache.ts";
import { loadMedia } from "../storage/media-cache.ts";

// Only uploaded files identify the bytes that left this device. The temporary row can
// still describe the full-size source, and a receipt can reorder or omit attachments.
async function register(owner: string, attachmentId: string, localBlob: Blob | Promise<Blob | undefined>) {
	await loadMedia(owner, { attachmentId }, "original", { localBlob });
}

export function stageSentPreviews(owner: string, receipt: Message, submitted?: OutboxRecord) {
	const { clientNonce, conversationId } = receipt;
	const generation = chatCacheGeneration();
	if (
		!clientNonce ||
		receipt.recalled ||
		receipt.senderKind !== "person" ||
		receipt.senderId !== owner ||
		receipt.id.startsWith("temp_") ||
		!receipt.attachments.length
	)
		return;

	// A live event can arrive without the queue record in hand.
	// Reserve the local lookup before publishing the formal attachment ids.
	const lookup = submitted
		? undefined
		: readChatCache<OutboxRecord>(outboxCacheKey(owner, conversationId, clientNonce)).catch(() => undefined);
	for (const attachment of receipt.attachments) {
		const match = (record: OutboxRecord | undefined) => {
			if (!ownedRecord(record, owner, conversationId, clientNonce) || stage(record) !== "submitted") return;
			const file = record.files.find((f) => f.uploaded?.id === attachment.id);
			if (
				!file?.uploaded ||
				file.optimize ||
				(file.uploaded.kind != null && attachment.kind !== file.uploaded.kind) ||
				(file.uploaded.mimeType != null && attachment.mimeType !== file.uploaded.mimeType) ||
				(attachment.size != null && attachment.size !== file.blob.size) ||
				(file.uploaded.size != null && file.uploaded.size !== file.blob.size)
			)
				return;
			if (file.sourceToken)
				void writeChatCache(attachmentSourceKey(owner, attachment.id), file.sourceToken, generation).catch(() => {});
			return file.blob;
		};
		const localBlob = submitted ? match(submitted) : lookup?.then(match);
		if (!localBlob) continue;
		void register(owner, attachment.id, localBlob).catch(() => {});
	}
}
