import { ClosedGroupNotice } from "@yonder/feature-members";
import type { Conversation } from "@yonder/protocol";
import type { TabId } from "@yonder/ui-shell";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";

export function frameTabLabels(t: TFunction): Record<TabId, string> {
	return {
		messages: t("nav.messages"),
		tasks: t("nav.tasks"),
		memory: t("nav.memory"),
		contacts: t("chatActions.contacts"),
	};
}

export function chatDockFor(composer: ReactNode, task: boolean, visible: boolean, conversation?: Conversation) {
	if (task) return composer;
	if (!visible || conversation?.kind === "system") return null;
	return conversation?.closedReason ? <ClosedGroupNotice conversation={conversation} /> : composer;
}
