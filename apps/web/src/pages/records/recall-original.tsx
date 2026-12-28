import { useBot, useConversations, useMe } from "@yonder/ui-data";
import { ArrowUpRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { requestPreset } from "../../app/draft-preset.ts";
import { primaryConversation } from "../conversation-presentation.tsx";
import { useOpenMemoryFile } from "../memory/memory-file-detail.tsx";
import { useSourceNavigation } from "../memory/memory-navigation.ts";
import { useOpenTaskDetail } from "../task-detail.tsx";
import type { PersonalRecord } from "./records-api.ts";

export function useOpenOriginal() {
	const navigate = useNavigate();
	const source = useSourceNavigation();
	const openFile = useOpenMemoryFile();
	const openTask = useOpenTaskDetail();
	return (r: PersonalRecord) => {
		if (r.meetingId) source.target(null, r.meetingId, r.title);
		else if (r.path) openFile(r.path, r.title);
		else if (r.itemId) {
			if (!openTask(r.itemId, r.title)) navigate(`/tasks/${encodeURIComponent(r.itemId)}`);
		} else if (r.conversationId)
			source.target({ type: "conversation", conversationId: r.conversationId, messageId: r.messageId ?? null });
		else if (r.entryId) navigate("/memory/timeline", { state: { memoryEntry: r.entryId } });
	};
}

export function originalAction(r: PersonalRecord) {
	if (r.meetingId) return "recall.transcript";
	if (r.path) return "recall.document";
	if (r.itemId) return "recall.work";
	if (r.conversationId) return "recall.conversation";
	if (r.entryId) return "recall.event";
	return undefined;
}

/** Reuse the chat draft handoff. Never sends a message. */
export function AskYonder({ draft }: { draft: string }) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const me = useMe().data;
	const bot = useBot();
	const main = primaryConversation(useConversations().data?.items, bot?.id);
	if (!me || !main) return null;
	return (
		<button
			className="recall-action"
			type="button"
			onClick={() => {
				requestPreset(me.member.id, main.id, draft);
				navigate("/ai");
			}}
		>
			{t("recall.ask")}
			<ArrowUpRight size={15} />
		</button>
	);
}
