import type { Conversation, Member } from "@yonder/protocol";

import { isPeopleConversation } from "./conversation-path.ts";

/** The ordinary direct chat with the contact whose handle is selected, when one already exists. */
export function directConversationFor(
	handle: string | null,
	contacts: readonly Member[] | undefined,
	conversations: readonly Conversation[] | undefined,
) {
	const member = handle ? contacts?.find((item) => item.handle === handle) : undefined;
	if (!member) return undefined;
	return conversations?.find(
		(item) =>
			item.kind === "direct" && isPeopleConversation(item) && item.members.some((peer) => peer.memberId === member.id),
	);
}
