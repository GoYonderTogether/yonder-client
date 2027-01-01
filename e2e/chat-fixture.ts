import type { Page, WebSocketRoute } from "@playwright/test";
import type {
	ConnectorRequestView,
	Conversation,
	FriendRequest,
	ItemDetail,
	Member,
	Message,
	Run,
	SubtaskSummary,
} from "@yonder/protocol";
import { quota } from "./fixtures/quota.ts";

// Only the automated browser uses these isolated API records. The product route is unmodified.
export const person: Member = {
	id: "chat-person",
	kind: "person",
	handle: "chatcheck",
	displayName: "界面验收用户",
	avatarUrl: null,
	bio: null,
	ownerId: null,
	isDefault: false,
	createdAt: "2026-11-15T00:00:00Z",
	version: 1,
};
export const bot: Member = {
	...person,
	id: "chat-bot",
	kind: "bot",
	handle: "chatbot",
	displayName: "界面验收 BOT",
	ownerId: person.id,
	isDefault: true,
};
export const conversation: Conversation = {
	id: "chat-route-check",
	kind: "direct",
	isPrimary: true,
	title: null,
	members: [person, bot].map(({ id, kind, handle, displayName, avatarUrl }) => ({
		memberId: id,
		kind,
		handle,
		displayName,
		avatarUrl,
	})),
	lastMessageAt: null,
	unreadCount: 0,
	pinned: true,
	version: 1,
};
export function message(id: string, body: string | null, self = false, streaming = false): Message {
	return {
		id,
		body,
		conversationId: conversation.id,
		senderId: self ? person.id : bot.id,
		senderKind: self ? "person" : "bot",
		type: "text",
		streaming,
		attachments: [],
		replyToId: null,
		createdAt: `2026-11-15T00:00:${id.slice(-2)}Z`,
		editedAt: null,
		version: 1,
	};
}
export const bodies = {
	question: "请检查双方消息的气泡、中文换行与代码显示。",
	answer: "收到。用户消息在右侧，BOT 回复在左侧，双方都保留独立气泡。\n\n**接下来**确认手机输入区与顶部面板。",
	long: `长链接与长代码应留在气泡内：\n\nhttps://example.org/${"very-long-path-".repeat(20)}\n\n\`\`\`ts\nconst filename = "${"long-value-".repeat(30)}";\n\`\`\`\n\n[这是一份很长很长很长很长的产品设计需求说明.pdf](/files/spec.pdf)`,
};
export async function isolateChat(
	page: Page,
	options: {
		dark?: boolean;
		group?: boolean;
		ownerId?: string;
		items?: Message[];
		locale?: "zh-CN" | "en";
		members?: Conversation["members"];
	} = {},
) {
	const items = options.items ?? [message("message-01", bodies.question, true), message("message-02", bodies.answer)];
	const current = {
		...conversation,
		members: options.members ?? conversation.members,
		// A group is never the account's primary (main Bot) conversation.
		...(options.group
			? { kind: "group" as const, title: "界面验收群聊", isPrimary: false, ownerId: options.ownerId }
			: {}),
	};
	const sent: { body: string; type: string; clientNonce: string }[] = [];
	const sockets = new Set<WebSocketRoute>();
	await page.addInitScript(
		({ dark, locale }) => {
			localStorage.setItem("yonder.locale", locale);
			localStorage.setItem("yonder.theme", dark ? "dark" : "light");
		},
		{ dark: options.dark, locale: options.locale ?? "zh-CN" },
	);
	await page.route("**/v1/**", async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (/^\/v1\/(?:attachments\/[^/]+|meetings\/[^/]+\/live\/photos\/[^/]+)\/download$/.test(path))
			return route.fulfill({ json: { url: null } });
		if (path.endsWith("/messages") && route.request().method() === "POST") {
			const payload = route.request().postDataJSON();
			sent.push(payload);
			const saved = { ...message(`sent-${sent.length + 10}`, payload.body, true), clientNonce: payload.clientNonce };
			items.push(saved);
			await route.fulfill({ json: { message: saved, clientNonce: payload.clientNonce } });
			return;
		}
		if (path === "/v1/providers") {
			// An empty fallback list, so no model can be picked on a page whose test is not about models.
			return route.fulfill({ json: { items: [], platformModels: [] } });
		}
		if (path.startsWith("/v1/models/task-sessions/"))
			return route.fulfill({
				json: { choice: null, effective: { providerId: "prv_platform", model: "m", payer: "platform" } },
			});
		// Scenes are read by the model page; a test that set its own answers here first.
		if (path === "/v1/models/scenes")
			return route.fulfill({
				json: {
					scenes: [
						{
							scene: "chat",
							choice: null,
							payer: "platform",
							effective: { providerId: "prv_platform", model: "m", payer: "platform" },
						},
					],
				},
			});
		if (/^\/v1\/models\/providers\/[^/]+\/references$/.test(path))
			return route.fulfill({ json: { references: { scenes: [], bots: [], taskSessions: [] } } });
		if (path.startsWith("/v1/connectors/custom/"))
			return route.fulfill({
				json: {
					manifest: { name: "", tools: [] },
					readAt: null,
					readOk: null,
					pollAt: null,
					pollFailed: null,
					pollCount: null,
					lastEventAt: null,
				},
			});
		if (path === "/v1/invite")
			return route.fulfill({
				json: {
					code: "isolated-invite",
					link: "https://example.test/i/isolated-invite",
					stats: { invitedCount: 0, grantedTotal: 0 },
					rewardRule: { newUserGets: 0, inviterGets: 0, maxInvites: null },
				},
			});
		const json =
			path === "/v1/auth/refresh"
				? { accessToken: "isolated-chat-ui", expiresIn: 3600 }
				: path === "/v1/me"
					? {
							member: person,
							bot,
							hasPassword: true,
							signInMethods: [],
							settings: { locale: options.locale ?? "zh-CN", theme: options.dark ? "dark" : "light" },
						}
					: path === "/v1/conversations"
						? { items: [current] }
						: path.endsWith("/messages")
							? { items, nextCursor: null, hasMore: false }
							: path === "/v1/health"
								? { ok: true, version: "isolated-chat-ui" }
								: path === "/v1/quota"
									? quota
									: path === "/v1/me/social"
										? { approved: "", drafts: [] }
										: { items: [] };
		await route.fulfill({ json });
	});
	await page.routeWebSocket("**/v1/realtime*", (socket) => {
		sockets.add(socket);
		socket.onClose(() => sockets.delete(socket));
		socket.onMessage(() => undefined);
	});
	function emit(
		event:
			| { type: "message.created" | "message.updated"; message: Message }
			| { type: "run.updated"; run: Run }
			| { type: "subtask.updated"; subtask: SubtaskSummary }
			| { type: "device.page.suggested"; page: string }
			| { type: "device.update.available" }
			| { type: "connector_request.updated"; request: ConnectorRequestView }
			| { type: "friend_request.updated"; request: FriendRequest }
			| { type: "connectors.changed" }
			| { type: "conversation.state_changed" | "conversation.removed"; conversationId: string }
			| { type: "member.removed"; memberId: string },
	) {
		for (const socket of sockets)
			socket.send(JSON.stringify({ ...event, eventId: crypto.randomUUID(), at: new Date().toISOString() }));
	}
	return {
		sent,
		connected: () => sockets.size > 0,
		disconnect: async () => {
			const current = [...sockets];
			sockets.clear();
			await Promise.all(current.map((socket) => socket.close({ code: 1012 })));
		},
		create: (message: Message) => emit({ type: "message.created", message }),
		update: (message: Message) => emit({ type: "message.updated", message }),
		updateRun: (run: Run) => emit({ type: "run.updated", run }),
		updateSubtask: (subtask: SubtaskSummary) => emit({ type: "subtask.updated", subtask }),
		suggestPage: (page: string) => emit({ type: "device.page.suggested", page }),
		updateOffer: () => emit({ type: "device.update.available" }),
		updateConnectorRequest: (request: ConnectorRequestView) => emit({ type: "connector_request.updated", request }),
		updateFriendRequest: (request: FriendRequest) => emit({ type: "friend_request.updated", request }),
		updateConnectors: () => emit({ type: "connectors.changed" }),
		removeConversation: (conversationId: string) => emit({ type: "conversation.removed", conversationId }),
		removeMember: (memberId: string) => emit({ type: "member.removed", memberId }),
		reloadConversation: () => emit({ type: "conversation.state_changed", conversationId: current.id }),
	};
}

/** The Bot's avatar and name are one status trigger on phone and desktop. */
export async function openBotStatus(page: Page) {
	await page.getByRole("button", { name: "助理状态", exact: true }).click();
}

export async function closeMyBots(page: Page) {
	await page.locator('[data-settings-detail="bots"]').waitFor();
	const back = page.getByRole("button", { name: "返回", exact: true });
	if (await back.isVisible()) await back.click();
	await page.getByRole("button", { name: "关闭", exact: true }).click();
}

export async function switchChatBot(page: Page, name: string) {
	const picker = page.locator("[data-bot-choices]");
	if (!(await picker.isVisible())) await openBotStatus(page);
	await picker.click();
	const choices = page.getByRole("dialog", { name: "切换助理" });
	await choices.getByRole("button", { name: new RegExp(`^打开与 ${name}`) }).click();
}

export async function openBotProfile(page: Page) {
	await openBotStatus(page);
	const dialog = page.getByRole("dialog", { name: "助理状态", exact: true });
	await dialog.getByRole("radio", { name: "设定" }).click();
	await dialog.getByRole("button", { name: "基本资料", exact: true }).click();
}

/** The recording points to the original chat. Its discussion has a separate, initially empty session. */
export async function recordingTask(
	page: Page,
	recording: { id: string; title: string; startedAt: number; durationMs: number; status?: string },
) {
	const { id, title, startedAt, durationMs } = recording;
	const session = { ...conversation, id: `discussion-${id}`, title, isPrimary: false };
	const item: ItemDetail = {
		id,
		title,
		source: "meeting",
		botMemberId: bot.id,
		conversationId: conversation.id,
		state: recording.status === "failed" ? "failed" : recording.status === "summarizing" ? "running" : "completed",
		startedAt: new Date(startedAt).toISOString(),
		endedAt: recording.status === "summarizing" ? null : new Date(startedAt + durationMs).toISOString(),
		result: null,
		failureReason: null,
		instruction: null,
		steps: [],
		cancellable: false,
		pausable: false,
	};
	await page.route(`**/v1/items/${id}`, (route) => route.fulfill({ json: item }));
	await page.route(`**/v1/items/${id}/session`, (route) => route.fulfill({ json: { conversation: session } }));
	await page.route(`**/v1/conversations/${session.id}/messages**`, (route) =>
		route.fulfill({ json: { items: [], nextCursor: null, hasMore: false } }),
	);
}
