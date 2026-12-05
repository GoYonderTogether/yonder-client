/**
 * Demo data for the five-pages prototype, written through the product's own paths: accounts sign in
 * by the dev SMS log, everything a person does (names, a second Bot, friends, visits, a group,
 * messages, an item, a reminder) goes through the HTTP API as that person, and the few things only
 * the server writes (a Bot's reply, the Bot's goal proposals) use the storage functions the server
 * itself calls.
 *
 * It refuses any database but `yonder_five_pages` and any API but the prototype's, and is safe to
 * run again: every step first looks for what it would write. Run it with the API up:
 *
 *   node scripts/proto/seed-five-pages.mjs
 *
 * The server checkout is `YONDER_SERVER_DIR` (default: the sibling worktree `../../../yonder`); the
 * API log is `E2E_API_LOG` (default `.e2e/api.log`), where the dev SMS sender writes its codes.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const API = process.env.SEED_API ?? "http://127.0.0.1:8191";
const DB_URL = process.env.DATABASE_URL ?? "postgres://yonder@127.0.0.1:5440/yonder_five_pages";
const PSQL = process.env.E2E_PSQL ?? "/opt/homebrew/opt/postgresql@17/bin/psql";
const CLIENT = fileURLToPath(new URL("../../", import.meta.url));
const SERVER = resolve(process.env.YONDER_SERVER_DIR ?? resolve(CLIENT, "../yonder"));
const LOG = resolve(process.env.E2E_API_LOG ?? resolve(CLIENT, ".e2e/api.log"));

if (!/\/yonder_five_pages$/.test(new URL(DB_URL).pathname)) {
	throw new Error("seed-five-pages only writes to the prototype database (yonder_five_pages)");
}
if (new URL(API).port !== "8191") throw new Error("seed-five-pages only talks to the prototype API on port 8191");

const storage = await import(pathToFileURL(resolve(SERVER, "packages/storage/src/index.ts")).href);
const goalsModule = await import(pathToFileURL(resolve(SERVER, "apps/cloud/src/understanding-goals.ts")).href);
const db = storage.createDatabase({ connectionString: DB_URL, maxConnections: 2 });

const PEOPLE = {
	me: { phone: "+8613700000001", name: "林夏" },
	mo: { phone: "+8613700000002", name: "陈墨", bot: "墨小助" },
	lin: { phone: "+8613700000003", name: "周岚", bot: "岚岚" },
	stranger: { phone: "+8613700000004", name: "沈川", bot: "川川" },
	xu: { phone: "+8613700000005", name: "许晴" },
};
const OWN_BOT = { displayName: "研究助手", botRoleLabel: "查资料、整理文献" };
const GROUP_TITLE = "周末徒步";
const IDEAS = [
	["每周复盘一次读书进展", "最近三周你多次提到想把读过的书记下来"],
	["把周报改成每周五发", "周报的发送时间你提过几次"],
	["每天睡前写三行日记", "你说过想睡前复盘一下，但没定下来"],
];
const ITEMS = ["整理上周的会议纪要", "对比三家云服务的价格"];
const REMINDER = "周五报名提醒";

async function http(token, path, body, method) {
	const response = await fetch(API + path, {
		method: method ?? (body === undefined ? "GET" : "POST"),
		headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const text = await response.text();
	const data = text ? JSON.parse(text) : null;
	if (!response.ok)
		throw new Error(`${method ?? (body === undefined ? "GET" : "POST")} ${path} ${response.status} ${text}`);
	return data;
}

async function signIn(phone) {
	const codes = () =>
		[...readFileSync(LOG, "utf8").matchAll(/code for (\+?\d+) is (\d{6})/gu)]
			.filter((entry) => entry[1] === phone)
			.map((entry) => entry[2]);
	const before = codes().length;
	// The code limits are per phone; the prototype database's hits and codes are cleared before each sign-in.
	execFileSync(PSQL, [DB_URL, "-c", "DELETE FROM rate_limit_hit; DELETE FROM sign_in_code"]);
	await http(null, "/v1/auth/code", { target: phone, purpose: "sign_in" });
	let code;
	for (let tries = 0; !code && tries < 50; tries += 1) {
		code = codes()[before];
		if (!code) await new Promise((done) => setTimeout(done, 100));
	}
	if (!code) throw new Error(`no sign-in code for ${phone} in ${LOG}`);
	const session = await http(null, "/v1/auth/sign-in", { target: phone, code, agreeTerms: true });
	return { token: session.accessToken, member: session.me.member, bot: session.me.bot };
}

const as = {};
for (const [key, person] of Object.entries(PEOPLE)) {
	as[key] = await signIn(person.phone);
	if (as[key].member.displayName !== person.name) {
		await http(as[key].token, "/v1/me", { displayName: person.name }, "PATCH");
		as[key].member.displayName = person.name;
	}
	if (person.bot && as[key].bot.displayName !== person.bot) {
		await http(as[key].token, `/v1/bots/${as[key].bot.id}`, { displayName: person.bot }, "PATCH");
		as[key].bot.displayName = person.bot;
	}
}
await http(as.me.token, "/v1/me/onboarding/complete", { skippedSteps: ["connect"] }).catch(() => {});

const list = async (key) => (await http(as[key].token, "/v1/conversations")).items;
const send = (key, conversationId, body, nonce) =>
	http(as[key].token, `/v1/conversations/${conversationId}/messages`, {
		type: "text",
		body,
		clientNonce: `seed-five-${nonce}`,
	});
/** A Bot's reply is the server's own write; the dev server has no model to produce one. */
const botSays = async (conversationId, botId, body, nonce) =>
	storage.insertMessage(db, {
		id: storage.newId("msg"),
		conversationId,
		senderId: botId,
		body,
		clientNonce: `seed-five-${nonce}`,
	});

try {
	// A second Bot for the demo account, so the AI page has a Bot switcher.
	const [secondBot] = await db.query(
		"SELECT id FROM member WHERE owner_member_id = $1 AND kind = 'bot' AND display_name = $2",
		[as.me.member.id, OWN_BOT.displayName],
	);
	if (!secondBot) await http(as.me.token, "/v1/bots", OWN_BOT);

	// Two friends: the demo account asks, they accept.
	for (const key of ["mo", "lin"]) {
		const contacts = await http(as.me.token, "/v1/contacts");
		if (contacts.items.some((contact) => contact.id === as[key].member.id)) continue;
		await http(as.me.token, "/v1/friend-requests", { memberId: as[key].member.id }).catch(() => {});
		const requests = await http(as[key].token, "/v1/friend-requests");
		const pending = requests.items.find((item) => item.status === "pending" && item.sender.id === as.me.member.id);
		if (pending) await http(as[key].token, `/v1/friend-requests/${pending.id}/accept`, {});
	}

	// 许晴 asks the demo account to be friends and waits: the 「新的朋友」 row has something to count.
	const incoming = await http(as.me.token, "/v1/friend-requests");
	if (!incoming.items.some((item) => item.sender.id === as.xu.member.id))
		await http(as.xu.token, "/v1/friend-requests", { memberId: as.me.member.id });

	// 陈墨: the person chat, and a chat with his Bot — both with messages.
	const personChat = (await list("me")).find(
		(conversation) =>
			conversation.kind === "direct" &&
			conversation.members.some((member) => member.memberId === as.mo.member.id) &&
			!conversation.visit,
	);
	let personChatId = personChat?.id;
	if (!personChatId)
		personChatId = (await http(as.me.token, "/v1/contacts", { memberId: as.mo.member.id })).conversationId;
	if (!personChat?.lastMessage) {
		await send("me", personChatId, "周六的徒步你去吗？", "mo-1");
		await send("mo", personChatId, "去，我把路线发你。", "mo-2");
		await send("me", personChatId, "好，早上八点地铁口见。", "mo-3");
	}

	const visitTo = async (hostKey, text, reply, nonce) => {
		let visit = (await list("me")).find((conversation) =>
			conversation.members.some((member) => member.memberId === as[hostKey].bot.id),
		);
		if (!visit) {
			await http(as.me.token, "/v1/visits", { handle: as[hostKey].bot.handle });
			visit = (await list("me")).find((conversation) =>
				conversation.members.some((member) => member.memberId === as[hostKey].bot.id),
			);
		}
		if (!visit) throw new Error(`no chat with ${hostKey}'s Bot`);
		// A friend's Bot is past the trial: its owner lets this chat run at their own cost.
		if (hostKey === "mo" && visit.visit?.state === "capped")
			await http(as[hostKey].token, `/v1/visits/${visit.visit.id}/approve`, { hostPays: true });
		const [existing] = await db.query("SELECT 1 FROM message WHERE conversation_id = $1 LIMIT 1", [visit.id]);
		if (!existing) {
			await send("me", visit.id, text, nonce);
			await botSays(visit.id, as[hostKey].bot.id, reply, nonce);
		}
	};
	await visitTo(
		"mo",
		"路线图在哪里能看到？",
		"路线和集合时间都在今天发给陈墨的那条消息里，我可以再整理成一页发你。",
		"mo-bot",
	);
	// 沈川 is not a friend: a chat with a stranger's Bot.
	await visitTo(
		"stranger",
		"你好，想了解一下你们做的活动。",
		"你好，这里可以先聊几句；想继续的话我会请沈川确认。",
		"stranger-bot",
	);

	// A group of both friends.
	if (!(await list("me")).some((conversation) => conversation.kind === "group" && conversation.title === GROUP_TITLE)) {
		const group = await http(as.me.token, "/v1/conversations/groups", {
			memberIds: [as.mo.member.id, as.lin.member.id],
			title: GROUP_TITLE,
		});
		const id = group.id ?? group.conversation?.id;
		await send("me", id, "这周六一起去爬山，大家方便吗？", "group-1");
		await send("lin", id, "我可以，带上相机。", "group-2");
	}

	// The AI page's own conversations: one exchange with the main Bot, one with the second Bot.
	const own = await list("me");
	const exchange = async (conversation, lines, nonce) => {
		const [existing] = await db.query("SELECT 1 FROM message WHERE conversation_id = $1 LIMIT 1", [conversation.id]);
		if (existing) return;
		for (const [index, [senderId, body]] of lines.entries()) {
			await storage.insertMessage(db, {
				id: storage.newId("msg"),
				conversationId: conversation.id,
				senderId,
				body,
				clientNonce: `seed-five-${nonce}-${index}`,
			});
		}
	};
	await exchange(
		own.find((conversation) => conversation.isPrimary),
		[
			[as.me.member.id, "帮我看看这周有什么安排"],
			[as.me.bot.id, "周六早上八点和陈墨、周岚一起徒步；周五 18:00 有一个报名提醒。其余时间还空着。"],
		],
		"primary",
	);
	const second = (
		await db.query("SELECT id FROM member WHERE owner_member_id = $1 AND kind = 'bot' AND display_name = $2", [
			as.me.member.id,
			OWN_BOT.displayName,
		])
	)[0];
	await exchange(
		own.find((conversation) => conversation.members.some((member) => member.memberId === second?.id)),
		[
			[as.me.member.id, "帮我找几篇关于长期记忆的综述"],
			[second.id, "好的，我先按「综述」和「近三年」筛一轮，整理好发你。"],
		],
		"research",
	);

	// Three suggestions the demo account's Bot proposed (they stay proposed until the owner adopts one).
	const primary = (await list("me")).find((conversation) => conversation.isPrimary);
	const goals = await http(as.me.token, "/v1/goals");
	for (const [title, outcome] of IDEAS) {
		if (goals.items.some((goal) => goal.title === title)) continue;
		await goalsModule.proposeGoal(db, {
			accountId: (await db.query("SELECT account_id FROM member WHERE id = $1", [as.me.member.id]))[0].account_id,
			botId: as.me.bot.id,
			conversationId: primary.id,
			title,
			outcome,
		});
	}

	// Two items in progress: a task started in its own conversation each, left running.
	const items = await http(as.me.token, "/v1/items");
	for (const [index, title] of ITEMS.entries()) {
		if (items.items.some((item) => item.title === title)) continue;
		await http(as.me.token, "/v1/items", { type: "text", body: title, clientNonce: `seed-five-item-${index}` });
	}

	// The dev server has no model, so those runs fail at once; the demo needs them in progress.
	for (const item of (await http(as.me.token, "/v1/items")).items.filter((entry) => ITEMS.includes(entry.title))) {
		const [run] = await db.query(
			"SELECT id FROM agent_run WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 1",
			[item.conversationId],
		);
		if (run) await storage.updateRun(db, run.id, { status: "running", failureReason: null, endedAt: null });
	}

	// One scheduled task: a weekly reminder.
	const schedules = await http(as.me.token, "/v1/schedules");
	if (!schedules.items.some((schedule) => schedule.title === REMINDER)) {
		await http(as.me.token, "/v1/schedules", {
			title: REMINDER,
			action: "reminder",
			message: "周五 18:00 提醒我报名",
			kind: "weekly",
			weekdays: [5],
			at: "18:00",
			timezone: "Asia/Shanghai",
		});
	}

	console.log(
		JSON.stringify(
			{
				me: { member: as.me.member.id, bot: as.me.bot.id, handle: as.me.member.handle },
				conversations: (await list("me")).map((conversation) => ({
					id: conversation.id,
					kind: conversation.kind,
					title: conversation.title,
					visit: conversation.visit?.role ?? null,
					members: conversation.members.map((member) => member.displayName),
				})),
			},
			null,
			2,
		),
	);
} finally {
	await db.close();
}
