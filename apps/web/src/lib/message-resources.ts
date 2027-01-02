import { type MessageResourceItem, normalizeMessageResources } from "@yonder/chat-model";
import type { Attachment } from "@yonder/protocol";
import type { CachedMessage } from "@yonder/ui-data";
import { splitLocalCopyLinks } from "../app/local-chat-copy.ts";

export type ResolvedMessageResources = {
	items: MessageResourceItem[];
	local: ReturnType<typeof splitLocalCopyLinks> | undefined;
	attachments: Attachment[];
	hasUnverifiedLegacyLinks: boolean;
};

export function deduplicateAttachments(attachments: readonly Attachment[]): Attachment[] {
	if (attachments.length <= 1) return attachments.slice();
	const seen = new Set<string>();
	const result: Attachment[] = [];
	for (const attachment of attachments) {
		if (seen.has(attachment.id)) continue;
		seen.add(attachment.id);
		result.push(attachment);
	}
	return result;
}

export function resolveMessageResources(
	message: CachedMessage,
	personId: string | undefined,
): ResolvedMessageResources {
	const local =
		message.senderKind === "person" &&
		personId &&
		message.senderId === personId &&
		!message.questionCard &&
		!message.options?.length &&
		message.body
			? splitLocalCopyLinks(message.body)
			: undefined;
	const attachments = deduplicateAttachments(message.attachments);
	const items = normalizeMessageResources({
		attachments,
		body: local ? message.body : null,
	});
	return {
		items,
		local,
		attachments,
		hasUnverifiedLegacyLinks: items.some((item) => item.unverifiedLegacyReference === true),
	};
}
