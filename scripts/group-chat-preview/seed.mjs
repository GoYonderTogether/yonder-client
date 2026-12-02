const SECOND_BOTS = {
	"qq-modding-nanliang": {
		name: "兼容复测 Bot",
		brief: "专注从群聊中提取加载器、客户端版本、渲染设置和复现步骤。区分已验证结果与待复测项。",
		owner: 1,
	},
	"wx-aaaworld": {
		name: "试玩回归 Bot",
		brief: "专注梳理群里提到的试玩观察、可复核证据和待重跑用例。不要把自动评分当作真实试玩反馈。",
		owner: 1,
	},
};

const PROACTIVE_SCENES = new Set(["qq-566-skate", "qq-zoo-skate", "qq-undergrad-tutors", "wx-three-person"]);

export function cloudClient(origin) {
	return async (path, { method = "GET", token, body } = {}) => {
		const response = await fetch(new URL(path, origin), {
			method,
			headers: {
				...(body ? { "content-type": "application/json" } : {}),
				...(token ? { authorization: `Bearer ${token}` } : {}),
			},
			...(body ? { body: JSON.stringify(body) } : {}),
		});
		if (!response.ok) {
			const error = await response.json().catch(() => null);
			throw new Error(`${method} ${path}: ${response.status} ${error?.error?.code ?? ""}`);
		}
		return response.status === 204 ? null : await response.json();
	};
}

export async function seedCatalog(db, api, storage, scenes) {
	const { newId, saveGroupBrief } = storage;
	await db.query(`CREATE TABLE IF NOT EXISTS local_group_preview (
		scene_id text PRIMARY KEY,
		snapshot jsonb NOT NULL
	)`);
	const seeded = new Map(
		(await db.query("SELECT scene_id, snapshot FROM local_group_preview")).map(({ scene_id, snapshot }) => [
			scene_id,
			snapshot,
		]),
	);
	const catalog = [];
	for (const scene of scenes) {
		let snapshot = seeded.get(scene.id);
		if (!snapshot) {
			const people = [];
			for (const name of scene.people) people.push(await createRole(api, name));
			const visitor = await createRole(api, "周新雨");
			const owner = people[0];
			const bots = [{ ...scene.bot, owner: 0 }];
			if (SECOND_BOTS[scene.id]) bots.push({ ...SECOND_BOTS[scene.id] });
			for (const [index, bot] of bots.entries()) {
				bot.id = people[bot.owner].botId;
				await api(`/v1/bots/${bot.id}`, {
					method: "PATCH",
					token: people[bot.owner].token,
					body: { displayName: bot.name, avatarColor: String(1 + ((catalog.length + index) % 6)) },
				});
			}

			// Existing friendships are starting conditions for the scenario. The owner includes every
			// initial group member and can issue a native invitation to this scene's visitor.
			for (const member of [...people.slice(1), visitor]) {
				await db.query(
					"INSERT INTO contact (id, owner_member_id, contact_member_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
					[newId("ctc"), owner.memberId, member.memberId],
				);
			}
			const conversation = await api("/v1/conversations/groups", {
				method: "POST",
				token: owner.token,
				body: {
					title: scene.title,
					memberIds: [...people.slice(1).map(({ memberId }) => memberId), bots[0].id],
				},
			});
			const conversationId = conversation.id;
			for (const bot of bots.slice(1)) {
				await api(`/v1/conversations/${conversationId}/members`, {
					method: "POST",
					token: people[bot.owner].token,
					body: { memberIds: [bot.id] },
				});
			}
			// Retain pre-existing chats as history, through the real message table. Replay never
			// sends old lines through chat dispatch, which would wake Bots as though sent now.
			const historyAt = scene.offsetsMs
				? Date.now() - 10 * 60_000 - scene.offsetsMs.at(-1)
				: Date.parse("2026-11-30T02:14:00Z") + catalog.length * 53 * 60_000;
			let latest;
			for (const [index, [speaker, body]] of scene.messages.entries()) {
				const offset = scene.offsetsMs?.[index] ?? (index * 61 + (index % 4) * 11) * 1000;
				latest = new Date(historyAt + offset + (scene.offsetsMs ? index : 0));
				await db.query(
					"INSERT INTO message (id, conversation_id, sender_member_id, type, body, created_at, updated_at) VALUES ($1,$2,$3,'text',$4,$5,$5)",
					[newId("msg"), conversationId, people[speaker].memberId, body, latest],
				);
			}
			await db.query("UPDATE conversation SET last_message_at = $2 WHERE id = $1", [conversationId, latest]);
			await db.query(
				"UPDATE message SET created_at = $2, updated_at = $2 WHERE conversation_id = $1 AND type = 'system'",
				[conversationId, new Date(historyAt - 60_000)],
			);
			for (const bot of bots) {
				await saveGroupBrief(db, { conversationId, botMemberId: bot.id, brief: bot.brief });
				// Large-community scenes start with explicit invocation. A few small established
				// groups preserve the native proactive setting so the two experiences can be tried.
				if (!PROACTIVE_SCENES.has(scene.id)) {
					await api(`/v1/conversations/${conversationId}/members/${bot.id}/level`, {
						method: "PUT",
						token: people[bot.owner].token,
						body: { level: "normal" },
					});
				}
			}
			snapshot = {
				conversationId,
				roles: people.map(({ accountId, memberId, name }) => ({ accountId, memberId, name })),
				visitor: { accountId: visitor.accountId, memberId: visitor.memberId, name: visitor.name },
				bots: bots.map(({ id, name, brief, owner }) => ({ id, name, brief, owner })),
			};
			await db.query("INSERT INTO local_group_preview (scene_id, snapshot) VALUES ($1,$2)", [scene.id, snapshot]);
		}
		catalog.push({
			...snapshot,
			id: scene.id,
			title: scene.title,
			topic: scene.topic,
			source: scene.source,
			messageCount: scene.messages.length,
		});
	}
	return catalog;
}

async function createRole(api, name) {
	const { accountId } = await api("/v1/dev/accounts", { method: "POST", body: { displayName: name } });
	const session = await issueSession(api, accountId);
	return { accountId, name, memberId: session.me.member.id, botId: session.me.bot.id, token: session.accessToken };
}

export function issueSession(api, accountId) {
	return api("/v1/dev/session", { method: "POST", body: { accountId } });
}
