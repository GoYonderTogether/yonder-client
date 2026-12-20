import { parseArgs } from "node:util";
import { buildInventory } from "../../asset-local/inventory.mjs";
import { scan, sources } from "../../asset-local/sources.mjs";
import { apiRequest, loadConfig, refreshSession } from "./config.mjs";
import { collectDocumentExcerpts } from "./document-excerpts.mjs";
import { syncPairedInventory } from "./inventory-pair.mjs";

// Keep only counters, even for sources that supply a text excerpt to the scanner.
export async function countInventory(selected, { documentRoot } = {}) {
	const counts = new Map(selected.map((id) => [id, { id, count: 0 }]));
	const months = new Map();
	await scan(selected, {
		...(documentRoot !== undefined ? { documentRoot } : {}),
		onItem({ source, kind, date }) {
			const when = new Date(date);
			const month = `${String(when.getFullYear()).padStart(4, "0")}-${String(when.getMonth() + 1).padStart(2, "0")}`;
			const key = month + kind;
			if (!months.has(key)) months.set(key, { month, kind, count: 0 });
			months.get(key).count++;
			counts.get(source).count++;
		},
		onSource({ id, status }) {
			counts.get(id).status = status;
		},
	});
	return buildInventory(
		{ selected, sources: [...counts.values()], months: [...months.values()] },
		new Date().toISOString(),
	);
}

async function session() {
	const config = await loadConfig();
	if (!config?.accessToken || !URL.canParse(config.serverUrl)) throw new Error("需要已有的 headless 登录会话。");
	const url = new URL(config.serverUrl);
	const loopback = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	if ((url.protocol !== "https:" && !loopback) || url.username || url.password || url.search || url.hash)
		throw new Error("盘点仅支持 HTTPS 或本机回环地址。");
	return config;
}

async function store(config, body) {
	const send = (token) =>
		apiRequest(config.serverUrl, "/v1/memory/inventory", {
			method: body ? "PUT" : "DELETE",
			body,
			token,
			redirect: "error",
		});
	try {
		await send(config.accessToken);
	} catch (error) {
		if (error.status !== 401 || !config.refreshToken) throw error;
		const updated = await refreshSession(config, "error");
		await send(updated.accessToken);
	}
}

export async function inventory(args) {
	let values;
	try {
		({ values } = parseArgs({
			args,
			allowPositionals: false,
			strict: true,
			options: {
				sources: { type: "string" },
				sync: { type: "boolean" },
				clear: { type: "boolean" },
				"document-root": { type: "string" },
				pair: { type: "boolean" },
				"pair-stdin": { type: "boolean" },
				"paired-sync": { type: "boolean" },
				"with-excerpts": { type: "boolean" },
				server: { type: "string" },
			},
		}));
	} catch (error) {
		if (error.code === "ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL")
			throw new Error("盘点命令不接受位置参数，配对码请通过标准输入传入。");
		throw error;
	}
	const documentRoot = values["document-root"];
	const pair = Boolean(values.pair);
	const pairStdin = Boolean(values["pair-stdin"]);
	const pairedSync = Boolean(values["paired-sync"]);
	const withExcerpts = Boolean(values["with-excerpts"]);
	const paired = pair || pairStdin || pairedSync;
	const selected = values.sources === undefined ? [] : [...new Set(values.sources.split(",").map((s) => s.trim()))];
	if (pairStdin && pairedSync) throw new Error("--pair-stdin 与 --paired-sync 不得同时使用。");
	if (pair && (pairStdin || pairedSync)) throw new Error("--pair 不得与 --pair-stdin 或 --paired-sync 同时使用。");
	if (withExcerpts && !(pair || pairedSync))
		throw new Error("--with-excerpts 仅可与 --pair 或 --paired-sync 配合使用，不得与 --pair-stdin 配合。");
	if (!paired && values.server !== undefined)
		throw new Error("--server 仅可与 --pair、--pair-stdin 或 --paired-sync 配合使用。");
	if (paired && values.server === undefined) throw new Error("配对盘点必须显式提供 --server。");
	if (paired && (values.sync || values.clear)) throw new Error("配对盘点不得与 --sync 或 --clear 同时使用。");
	if (paired && documentRoot === undefined) throw new Error("配对盘点必须指定 --document-root。");
	if (
		values.clear
			? values.sources !== undefined || values.sync || documentRoot !== undefined
			: !selected.length || selected.some((id) => !sources.some((source) => source.id === id))
	)
		throw new Error("请用 --sources 明确选择来源，或单独使用 --clear。");
	if (documentRoot !== undefined) {
		if (values.sync || values.clear) throw new Error("--document-root 不得与 --sync 或 --clear 同时使用。");
		if (selected.length !== 1 || selected[0] !== "documents")
			throw new Error("--document-root 仅限 --sources documents 单独使用。");
		if (!documentRoot.trim() || documentRoot.includes("\0")) throw new Error("--document-root 必须为非空绝对路径。");
	}
	if (paired) {
		let excerptStats = null;
		const result = await syncPairedInventory({
			server: values.server,
			documentRoot,
			pair,
			pairStdin,
			withExcerpts,
			scanDocuments: () => countInventory(selected, { documentRoot }),
			...(withExcerpts
				? {
						scanExcerpts: async (root) => {
							const collected = await collectDocumentExcerpts(root);
							excerptStats = collected.stats;
							return collected;
						},
					}
				: {}),
		});
		if (withExcerpts) {
			console.error(
				`已通过配对令牌同步指定工作文件目录的盘点计数与文档摘录（包含 ${excerptStats?.included ?? 0} 行，忽略 ${excerptStats?.linesOmitted ?? 0} 行，跳过 ${excerptStats?.filesSkipped ?? 0} 个文件）。`,
			);
		} else {
			console.error(
				pair || pairStdin
					? "已通过配对令牌同步指定工作文件目录的盘点计数。"
					: "已使用配对令牌同步指定工作文件目录的盘点计数。",
			);
		}
		return result;
	}
	const config = values.sync || values.clear ? await session() : null;
	if (values.sync) console.error("仅同步按月分类计数、盘点时间和来源状态，不上传正文、文件名或路径。");
	const result = values.clear ? undefined : await countInventory(selected, { documentRoot });
	if (config) {
		try {
			await store(config, result);
		} catch (error) {
			throw new Error(`盘点请求失败${error.status ? `（HTTP ${error.status}）` : ""}，请检查服务地址和登录状态。`);
		}
		console.error(values.clear ? "已清除当前账号的盘点汇总。" : "已同步当前账号的盘点汇总。");
	}
	return result;
}
