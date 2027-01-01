import { useLocation, useNavigate } from "react-router";
import { useOpenMemoryFile } from "../memory/memory-file-detail.tsx";
import { useSourceNavigation } from "../memory/memory-navigation.ts";
import { recordTaskLink } from "./recall-model.ts";
import type { PersonalRecord } from "./records-api.ts";

export function useOpenOriginal(r: PersonalRecord) {
	const navigate = useNavigate();
	const location = useLocation();
	const source = useSourceNavigation();
	const openFile = useOpenMemoryFile();
	const { path, conversationId, messageId, entryId } = r;
	if (path) return { label: "recall.document", open: () => openFile(path, r.title) };
	if (r.itemId) {
		const task = recordTaskLink(r, location, true);
		if (!task || location.state?.recordTaskUnavailable) return;
		return { label: "recall.work", open: () => navigate(task.to, { state: task.state }) };
	}
	if (conversationId)
		return {
			label: "recall.conversation",
			open: () => source.target({ type: "conversation", conversationId, messageId: messageId ?? null }),
		};
	if (entryId)
		return { label: "recall.event", open: () => navigate("/memory/timeline", { state: { memoryEntry: entryId } }) };
}
