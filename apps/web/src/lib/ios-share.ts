import { createEndpoints } from "@yonder/api-client";
import type { Conversation } from "@yonder/protocol";
import { type DataProviderProps, keys, useData, useDataQueryClient, useSessionStore } from "@yonder/ui-data";
import { useEffect } from "react";

// Serialize native mutations. In particular, an in-flight update must finish before logout clears it.
let pending = Promise.resolve();
let generation = 0;

function native(command: string, args: Record<string, unknown>) {
	pending = pending
		.then(async () => {
			const { invoke } = await import("@tauri-apps/api/core");
			await invoke(`plugin:yonder-ios-keychain|${command}`, args);
		})
		.catch(() => {
			// Sharing is optional in older shells and must not block sign-in or chat delivery.
		});
	return pending;
}

function recipient(items: Conversation[]) {
	const main = items.find((item) => item.isPrimary && item.kind === "direct" && !item.visit && !item.closedReason);
	if (main?.members.length !== 2) return null;
	const bot = main.members.find((member) => member.kind === "bot");
	const owner = main.members.find((member) => member.kind === "person");
	if (!bot?.displayName || !owner?.memberId) return null;
	return { accountId: owner.memberId, conversationId: main.id, botName: bot.displayName };
}

export function clearShareDestination() {
	generation++;
	return native("set_share_destination", { value: null });
}

export const syncShareDestination: NonNullable<DataProviderProps["onSessionReady"]> = async (client, queries) => {
	const revision = ++generation;
	const accessToken = client.accessToken;
	const baseURL = client.baseUrl;
	if (!accessToken || !baseURL) return;
	// Join a live conversation request, but never authorize the extension from a restored profile.
	try {
		const { items } = await queries.fetchQuery({
			queryKey: keys.conversations.list(),
			queryFn: () => createEndpoints(client).conversations(),
			staleTime: 0,
		});
		if (revision !== generation || accessToken !== client.accessToken) return;
		const target = recipient(items);
		if (!target) return clearShareDestination();
		await native("set_share_destination", { value: JSON.stringify({ ...target, baseURL, accessToken }) });
	} catch {
		// A brief outage must not discard the user's confirmed, pending shares.
	}
};

export function donateShareRecipient(owner: string, conversation: string) {
	// Native code matches both IDs against the currently verified destination. Never pass the message itself.
	void native("donate_share_recipient", { owner, conversation });
}

// An extension can queue a confirmed share while the host is suspended or offline.
// Revalidate the account before handing that work back to native delivery.
export function useIosShareRecovery(ios: boolean) {
	const { client } = useData();
	const queries = useDataQueryClient();
	const status = useSessionStore((session) => session.status);
	useEffect(() => {
		if (!ios) return;
		if (status === "signed-out") void clearShareDestination();
		if (status !== "signed-in") return;
		const resume = () => {
			if (document.visibilityState === "visible" && navigator.onLine !== false) syncShareDestination(client, queries);
		};
		document.addEventListener("visibilitychange", resume);
		window.addEventListener("online", resume);
		return () => {
			document.removeEventListener("visibilitychange", resume);
			window.removeEventListener("online", resume);
		};
	}, [client, ios, queries, status]);
}
