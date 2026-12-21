import type { Page } from "@playwright/test";
import type { Message } from "@yonder/protocol";
import { conversation, message } from "../chat-fixture.ts";

type Target = { id: string; title: string };

export function linkedReply(
	question: Message,
	...references: (Target & { kind: "item" | "schedule" | "goal" })[]
): Message {
	const reply = message("linked-02", "可以打开详情查看。");
	return {
		...reply,
		run: {
			id: "linked-run",
			conversationId: conversation.id,
			messageId: reply.id,
			userMessageId: question.id,
			status: "completed",
			activity: references.map(({ kind, id, title }) => ({ label: title, ref: { kind, id, title } })),
		},
	};
}

// The watches list opens an intake conversation through its connector session ID.
export async function watchedSessions(page: Page, ...sessions: Target[]) {
	const connectors = sessions.map(({ id, title }) => ({
		connectorId: `custom:${id}`,
		name: title,
		deviceId: "device",
		deviceName: "Mac",
		online: true,
		status: "quiet",
		lastCheckedAt: new Date().toISOString(),
		lastCheckOutcome: "no_change",
		lastCheckCount: 0,
		sessionId: id,
	}));
	await page.route("**/v1/watches", (route) => route.fulfill({ json: { connectors, schedules: [], goals: [] } }));
	await page.route("**/v1/schedules", (route) => route.fulfill({ json: { items: [] } }));
}
