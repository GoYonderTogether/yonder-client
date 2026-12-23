import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useApi } from "../query/provider.tsx";
import { chatCacheGeneration } from "../storage/chat-cache.ts";
import { chatOutbox } from "./chat-outbox.ts";

// Opening the menu must never initiate delivery. retry() can send if the choice expired.
export function useReviewQueuedAttachment(conversationId: string | null, personId: string | undefined) {
	const outbox = chatOutbox(useQueryClient(), useApi());
	const generation = chatCacheGeneration();
	return useCallback(
		async (nonce: string) => {
			if (conversationId && personId && generation === chatCacheGeneration())
				return outbox.review(conversationId, personId, nonce);
		},
		[conversationId, personId, outbox, generation],
	);
}
