import type { Conversation } from "@yonder/protocol";
import type { TabId } from "@yonder/ui-shell";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import { ClosedGroupNotice } from "../features/members/index.ts";

export function frameTabLabels(t: TFunction): Record<TabId, string> {
	return {
		ai: t("nav.ai"),
		memory: t("nav.memory"),
		ideas: t("nav.ideas"),
		tasks: t("nav.tasks"),
		people: t("nav.people"),
	};
}

export function chatDockFor(composer: ReactNode, task: boolean, visible: boolean, conversation?: Conversation) {
	if (task) return composer;
	if (!visible || conversation?.kind === "system") return null;
	return conversation?.closedReason ? <ClosedGroupNotice conversation={conversation} /> : composer;
}
