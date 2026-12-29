import type { Message } from "@yonder/protocol";

/** A message as the query cache holds it: the server's copy plus this tab's send state. */
export type CachedMessage = Message & {
	sendType?: "voice";
	pending?: boolean;
	queuedLocally?: boolean;
	sendFailed?: boolean;
	storageBlocked?: boolean;
	skillIds?: string[];
	mentionedMemberIds?: string[];
	recordingSync?: "queued" | "uploading" | "submitted" | "failed" | "storageFull";
};
