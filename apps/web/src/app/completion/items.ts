import type { ConversationMember, Member } from "@yonder/protocol";
import type { CompletionItem } from "./tokens.ts";

export function completionItems(
	contacts: readonly Member[],
	members: readonly ConversationMember[],
	bot: Member | undefined,
	compactLabel?: string,
): CompletionItem[] {
	const people = new Map<string, CompletionItem>();
	for (const member of [...contacts, ...(bot ? [bot] : [])]) {
		people.set(member.id, {
			id: member.id,
			kind: "member",
			name: member.displayName,
			memberKind: member.kind,
			avatarUrl: member.avatarUrl,
		});
	}
	for (const member of members) {
		people.set(member.memberId, {
			id: member.memberId,
			kind: "member",
			name: member.displayName,
			memberKind: member.kind,
			avatarUrl: member.avatarUrl,
		});
	}
	return [
		...(compactLabel
			? [{ id: "command:compact", kind: "command" as const, name: "compact", description: compactLabel }]
			: []),
		...people.values(),
	];
}
