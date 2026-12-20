import { parseArgs } from "node:util";
import { buildInventory } from "../../asset-local/inventory.mjs";
import { scan, sources } from "../../asset-local/sources.mjs";
import { apiRequest, loadConfig, refreshSession } from "./config.mjs";

// Keep only counters, even for sources that supply a text excerpt to the scanner.
export async function countInventory(selected) {
	const counts = new Map(selected.map((id) => [id, { id, count: 0 }]));
	const months = new Map();
	await scan(selected, {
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
	const { values } = parseArgs({
		args,
		options: { sources: { type: "string" }, sync: { type: "boolean" }, clear: { type: "boolean" } },
	});
	const selected = [...new Set(values.sources?.split(",").map((s) => s.trim()))];
	if (
		values.clear
			? values.sources !== undefined || values.sync
			: !selected.length || selected.some((id) => !sources.some((source) => source.id === id))
	)
		throw new Error("请用 --sources 明确选择来源，或单独使用 --clear。");
	const config = values.sync || values.clear ? await session() : null;
	if (values.sync) console.error("仅同步按月分类计数、盘点时间和来源状态，不上传正文、文件名或路径。");
	const result = values.clear ? undefined : await countInventory(selected);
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
