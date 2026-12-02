/** Starts the real client and Cloud together for the local group-chat walkthrough. */
import { randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadScenes } from "./catalog.mjs";
import { cloudClient, issueSession, seedCatalog } from "./seed.mjs";

const privateWeChat = process.argv.includes("--private-wechat");
const privateRoot = join(homedir(), ".local/state/yonder-real-chat-20261202");
const scenes = privateWeChat ? readPrivateScenes() : await loadScenes();
if (process.argv.includes("--check")) {
	console.log(
		`${scenes.length} groups · ${scenes.reduce((count, scene) => count + scene.messages.length, 0)} messages`,
	);
	process.exit(0);
}

const root = fileURLToPath(new URL("../../", import.meta.url));
const serverRoot = resolve(
	process.env.YONDER_GROUP_PREVIEW_SERVER ?? join(dirname(root.replace(/\/$/, "")), "group-chat-replay-server"),
);
const stateDir = privateWeChat ? join(privateRoot, "objects") : join(root, ".data/group-chat-preview");
const database = new URL(
	`postgresql://127.0.0.1:5432/${privateWeChat ? "yonder_real_chat_20261202" : "yonder_group_preview_20261202"}`,
);
database.username = userInfo().username;
const apiPort = privateWeChat ? 8103 : 8098;
const webPort = privateWeChat ? 5197 : 5188;
const origin = `http://127.0.0.1:${webPort}`;
const apiOrigin = `http://127.0.0.1:${apiPort}`;
const appModule = pathToFileURL(join(serverRoot, "apps/cloud/src/application.ts")).href;
const storageModule = pathToFileURL(join(serverRoot, "packages/storage/src/index.ts")).href;
const deepSeekKey = process.argv.includes("--live-model") ? readModelKey() : undefined;
await mkdir(stateDir, { recursive: true, mode: 0o700 });

const [{ createApplication }, storage, { createServer }] = await Promise.all([
	import(appModule),
	import(storageModule),
	import("vite"),
]);
const cloud = await createApplication(
	{
		NODE_ENV: "development",
		DATABASE_URL: database.href,
		TOKEN_SECRET: randomBytes(32).toString("hex"),
		PORT: String(apiPort),
		PUBLIC_BASE_URL: origin,
		YONDER_OBJECT_ROOT: stateDir,
		YONDER_DEV_ACCOUNTS: "1",
		...(deepSeekKey
			? { YONDER_PROVIDER_DEEPSEEK_KEY: deepSeekKey, YONDER_SECRET_KEY: randomBytes(32).toString("hex") }
			: {}),
	},
	{
		singleHost: true,
		fetcher(input, init) {
			const url = new URL(input instanceof Request ? input.url : input);
			if (url.origin !== "https://api.deepseek.com" || !/\/(?:models|chat\/completions)$/.test(url.pathname)) {
				throw new Error("Only the preview's DeepSeek chat model can connect upstream");
			}
			return fetch(input, { ...init, redirect: "error" });
		},
	},
);

try {
	await cloud.gateway.listen(apiPort, "127.0.0.1");
	const api = cloudClient(apiOrigin);
	const catalog = await seedCatalog(cloud.db, api, storage, scenes);
	const [model] = await cloud.db.query(
		"SELECT default_model FROM provider WHERE account_id IS NULL AND name = 'DeepSeek' AND enabled",
	);
	process.env.YONDER_API_PROXY = apiOrigin;
	const vite = await createServer({
		root: join(root, "apps/web"),
		define: { "import.meta.env.VITE_YONDER_GROUP_CHAT_PREVIEW": "true" },
		plugins: [previewMiddleware(catalog, api, cloud.db, model?.default_model ?? null)],
		server: { host: "127.0.0.1", port: webPort, strictPort: true },
	});
	await vite.listen();
	console.log(`\n群聊演练 · ${catalog.length} 个群 · ${origin}/dev/group-chat-preview`);
	for (const signal of ["SIGINT", "SIGTERM"]) {
		process.once(signal, () => void Promise.all([vite.close(), cloud.close()]).finally(() => process.exit(0)));
	}
} catch (error) {
	await cloud.close();
	throw error;
}

function previewMiddleware(catalog, api, db, liveModel) {
	return {
		name: "yonder-local-group-preview",
		configureServer(vite) {
			vite.middlewares.use("/__group-preview", (request, response, next) => {
				const url = new URL(request.url ?? "/", origin);
				if (request.method === "GET" && url.pathname === "/catalog") {
					const publicCatalog = catalog.map(({ visitor, roles, bots, ...scene }) => ({
						...scene,
						roles: roles.map(({ accountId, name }) => ({ accountId, name })),
						visitor: { accountId: visitor.accountId, name: visitor.name },
						bots: bots.map(({ name, brief, owner }) => ({ name, brief, owner })),
					}));
					sendJson(response, 200, { catalog: publicCatalog, liveModel });
				} else if (request.method === "POST" && url.pathname === "/join") {
					if (request.headers.origin !== origin) {
						sendJson(response, 403, { message: "请从本机演练页面加入群聊。" });
						return;
					}
					const scene = catalog.find(({ id }) => id === url.searchParams.get("scene"));
					if (!scene) {
						sendJson(response, 404, { message: "找不到这个演练群。" });
						return;
					}
					void joinGroup(api, db, scene).then(
						() => sendJson(response, 200, { ok: true }),
						() => sendJson(response, 409, { message: "群聊已关闭或没有可代发邀请的群主。" }),
					);
				} else next();
			});
		},
	};
}

async function joinGroup(api, db, { conversationId, roles, visitor }) {
	const [row] = await db.query(
		`SELECT c.owner_member_id, cm.member_id AS visitor_id, cm.removed_at
		 FROM conversation c LEFT JOIN conversation_member cm ON cm.conversation_id = c.id AND cm.member_id = $2
		 WHERE c.id = $1 AND c.dissolved_at IS NULL`,
		[conversationId, visitor.memberId],
	);
	const owner = roles.find(({ memberId }) => memberId === row?.owner_member_id);
	if (!owner) throw new Error("Group is closed or has no fixture owner");
	if (row.visitor_id && !row.removed_at) return;
	const session = await issueSession(api, owner.accountId);
	await api(`/v1/conversations/${conversationId}/members`, {
		method: "POST",
		token: session.accessToken,
		body: { memberIds: [visitor.memberId] },
	});
}

function sendJson(response, status, body) {
	response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
	response.end(JSON.stringify(body));
}

function readModelKey() {
	const file = openSync(join(homedir(), ".config/yonder/deepseek-e2e.key"), constants.O_RDONLY | constants.O_NOFOLLOW);
	try {
		const stat = fstatSync(file);
		if (!stat.isFile() || (stat.mode & 0o7777) !== 0o600 || stat.uid !== process.getuid()) {
			throw new Error("Expected the local model test key to be user-owned and mode 0600");
		}
		const key = readFileSync(file, "utf8").trim();
		if (!key || /\s/.test(key)) throw new Error("Invalid local model test key");
		return key;
	} finally {
		closeSync(file);
	}
}

function readPrivateScenes() {
	const file = openSync(join(privateRoot, "scenes.json"), constants.O_RDONLY | constants.O_NOFOLLOW);
	let data;
	try {
		const stat = fstatSync(file);
		if (!stat.isFile() || (stat.mode & 0o7777) !== 0o600 || stat.uid !== process.getuid()) {
			throw new Error("Expected the WeChat sample file to be user-owned and mode 0600");
		}
		data = JSON.parse(readFileSync(file, "utf8"));
	} finally {
		closeSync(file);
	}
	if (!Array.isArray(data) || !data.length) throw new Error("No private group samples to replay");
	const ids = new Set();
	const titles = new Set();
	for (const [index, scene] of data.entries()) {
		const { id, title, people, messages, offsetsMs, bot } = scene;
		const uniquePeople = Array.isArray(people) && people.length >= 2 && new Set(people).size === people.length;
		const offsetsAreOrdered =
			Array.isArray(offsetsMs) &&
			offsetsMs.length === messages?.length &&
			offsetsMs.every((offset, i) => Number.isSafeInteger(offset) && offset >= (offsetsMs[i - 1] ?? 0));
		if (
			!/^wx-real-[a-z0-9-]+$/.test(id) ||
			ids.has(id) ||
			!title?.trim() ||
			titles.has(title) ||
			!uniquePeople ||
			!people.every((person) => typeof person === "string" && person.trim()) ||
			!Array.isArray(messages) ||
			!messages.length ||
			!offsetsAreOrdered ||
			!bot?.name?.trim() ||
			!messages.every(
				([speaker, body]) => Number.isInteger(speaker) && people[speaker] && typeof body === "string" && body.trim(),
			)
		)
			throw new Error(`Invalid WeChat replay scene at index ${index}`);
		ids.add(id);
		titles.add(title);
	}
	return data.map((scene) => ({ ...scene, source: "wechat" }));
}
