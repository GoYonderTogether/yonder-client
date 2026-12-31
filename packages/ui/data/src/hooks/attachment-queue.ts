import type { CachedMessage } from "../realtime/cached-message.ts";
import { openChatCache, outboxCacheKey } from "../storage/chat-cache.ts";
import type { OutboxRecord } from "./chat-outbox.ts";

type RecordValue = OutboxRecord | CachedMessage;
export function ownedRecord(
	value: RecordValue | undefined,
	owner: string,
	conversation?: string,
	nonce?: string,
): value is OutboxRecord {
	if (!value || !("request" in value)) return false;
	const { message, request } = value;
	return (
		message.senderKind === "person" &&
		message.senderId === owner &&
		!!request.clientNonce &&
		!request.clientNonce.startsWith("option:") &&
		message.clientNonce === request.clientNonce &&
		message.id === `temp_${request.clientNonce}` &&
		(conversation === undefined || message.conversationId === conversation) &&
		(nonce === undefined || request.clientNonce === nonce)
	);
}

// A legacy incomplete upload never reached POST unless saved ids had already been reset.
export function stage(entry: OutboxRecord) {
	return (
		entry.stage ??
		(entry.recoveredAttachments === undefined && entry.files.some((f) => !f.uploaded) ? "refused" : "submitted")
	);
}

export function hasAttachments(entry: OutboxRecord) {
	return Boolean(entry.files.length || entry.request.attachmentIds?.length || entry.message.attachments.length);
}
export function queueState(entry: OutboxRecord) {
	if (entry.message.pending) return "send";
	// A voice clip waits for an explicit click on its own bubble. It is not
	// an attachment review barrier for later messages or a discardable tail.
	if (!entry.message.sendFailed || entry.request.type === "voice" || !hasAttachments(entry)) return "skip";
	return stage(entry) === "refused" ? "choose" : "retry";
}
export function ordered(entries: RecordValue[], owner: string, conversation?: string) {
	return entries
		.filter((e): e is OutboxRecord => ownedRecord(e, owner, conversation) && queueState(e) !== "skip")
		.sort(
			(a, b) =>
				a.message.createdAt.localeCompare(b.message.createdAt) ||
				a.request.clientNonce.localeCompare(b.request.clientNonce),
		);
}
export type AttachmentChoice = {
	generation: number;
	owner: string;
	conversation: string;
	nonce: string;
	createdAt: string;
	following: string[];
	canDiscardAll: boolean;
	label: string;
	nextLabel: string;
};
export function reviewQueue(
	entries: RecordValue[],
	owner: string,
	conversation: string,
	nonce: string,
	generation: number,
): AttachmentChoice | undefined {
	const [head, ...rest] = ordered(entries, owner, conversation);
	if (!head || head.request.clientNonce !== nonce || queueState(head) !== "choose") return;
	return {
		generation,
		owner,
		conversation,
		nonce,
		createdAt: head.message.createdAt,
		following: rest.map((e) => e.request.clientNonce),
		canDiscardAll: rest.every((e) => stage(e) !== "submitted"),
		label: head.message.attachments.map((a) => a.name).join(", "),
		nextLabel: rest
			.map(({ message }) => message.body?.trim() || message.attachments.map((a) => a.name).join(", "))
			.join(" · ")
			.slice(0, 240),
	};
}

// Recheck the exact set inside a single transaction. A crash cannot release the tail halfway through a discard.
export async function commitChoice(choice: AttachmentChoice, action: "continue" | "discard", valid: () => boolean) {
	const { owner, conversation, nonce, following, generation } = choice;
	const prefix = outboxCacheKey(owner, conversation);
	const db = await openChatCache();
	return new Promise<boolean>((resolve, reject) => {
		const tx = db.transaction("records", "readwrite");
		const store = tx.objectStore("records");
		const request = store.getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
		let changed = false;
		tx.onabort = () => reject(tx.error);
		tx.oncomplete = () => resolve(changed);
		request.onsuccess = () => {
			if (!valid()) return;
			const live = reviewQueue(request.result, owner, conversation, nonce, generation);
			if (
				!live ||
				live.createdAt !== choice.createdAt ||
				live.following.length !== following.length ||
				live.following.some((n, i) => n !== following[i]) ||
				(action === "discard" && !live.canDiscardAll)
			)
				return;
			store.delete(prefix + nonce);
			if (action === "discard") for (const n of following) store.delete(prefix + n);
			changed = true;
		};
	});
}
