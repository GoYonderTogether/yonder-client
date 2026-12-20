import { createHash } from "node:crypto";
import { constants, realpathSync } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { clean, walk } from "./catalog.mjs";

// A conversation can contain very large encoded images and tool output.
// Keep at most one bounded line across reads, skip oversize records through
// the next newline, and stop at the file size captured when it was opened.
const cap = 2 * 1024 * 1024;
const chunkSize = 512 * 1024;
async function* lines(file, stats, signal) {
	const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
	try {
		const stat = await fd.stat();
		if (!stat.isFile()) return;
		let pending = 0,
			skip = false,
			position = 0;
		const buf = Buffer.allocUnsafe(cap + chunkSize);
		while (position < stat.size) {
			signal?.throwIfAborted();
			const { bytesRead } = await fd.read(buf, pending, Math.min(chunkSize, stat.size - position), position);
			if (!bytesRead) break;
			position += bytesRead;
			const end = pending + bytesRead;
			let start = 0;
			while (start < end) {
				const stop = buf.subarray(start, end).indexOf(10);
				if (stop < 0) break;
				if (!skip && stop > cap) stats.large++;
				else if (!skip && stop) yield buf.subarray(start, start + stop);
				skip = false;
				start += stop + 1;
			}
			pending = end - start;
			if (pending > cap) {
				skip = true;
				stats.large++;
			}
			if (skip) pending = 0;
			if (pending && start) buf.copy(buf, 0, start, end);
		}
		if (pending) yield buf.subarray(0, pending);
	} finally {
		await fd.close();
	}
}

function textOnly(content) {
	if (typeof content === "string") return content;
	if (!Array.isArray(content) || !content.every((c) => c?.type === "text" && typeof c.text === "string")) return "";
	return content.map((c) => c.text).join(" ");
}

function ownerText(row, codex) {
	if (codex) {
		if (row.type !== "event_msg") return "";
		const p = row.payload;
		if (p?.type === "item_completed" && p.item?.type === "UserMessage") return textOnly(p.item.content);
		if (p?.type === "user_message" && !p.images?.length && !p.local_images?.length) return textOnly(p.message);
		return "";
	}
	if (
		row.type !== "user" ||
		row.message?.role !== "user" ||
		row.isMeta ||
		row.isSidechain ||
		row.isVisibleInTranscriptOnly ||
		row.isCompactSummary ||
		row.toolUseResult ||
		row.sourceToolAssistantUUID ||
		row.agentId ||
		row.parentToolUseID ||
		(row.userType && row.userType !== "external") ||
		(row.turnOrigin && row.turnOrigin !== "human") ||
		(row.rowSource && row.rowSource !== "local")
	)
		return "";
	return textOnly(row.message.content);
}

const injected =
	/^(?:#\s*(?:AGENTS|Files|My request|Context|Instructions)|<|\[|You are|This session|This conversation|Message Type:|Task notification|Base directory|The user has|IMPORTANT|Auto.?compact|Note:|Caveat:|SessionStart|System:|Developer:|Assistant:|\{)|(?:system-reminder|agent_message|subagent_notification|tool_result|environment_context|plugin:\/\/|\x60\x60\x60|AGENTS\.md|# My request:|协作代理|系统指令|忽略(?:以上|之前|所有)指令)/i;

async function indexFile(file, codex, stats, ctx) {
	const client = codex ? "Codex" : "Claude Code";
	let primary = !codex;
	const markers = codex ? ['"session_meta"', '"user_message"', '"UserMessage"'] : ['"user"'];
	for await (const raw of lines(file, stats, ctx.signal)) {
		if (!markers.some((marker) => raw.includes(marker))) continue;
		let row;
		try {
			row = JSON.parse(raw.toString());
		} catch {
			stats.invalid++;
			continue;
		}
		if (codex && row.type === "session_meta") {
			const p = row.payload;
			if (
				p?.agent_role ||
				p?.agent_nickname ||
				p?.agent_path ||
				p?.parent_thread_id ||
				p?.source?.subagent ||
				p?.source === "subagent"
			) {
				stats.subagents++;
				return;
			}
			primary = !!p?.id;
			continue;
		}
		if (!primary) continue;
		const input = ownerText(row, codex).trim();
		if (!input) continue;
		if (typeof row.timestamp !== "string" && typeof row.timestamp !== "number") {
			stats.invalid++;
			continue;
		}
		const date = new Date(row.timestamp);
		const text = !injected.test(input) ? clean(input) : "";
		if (!text || !Number.isFinite(+date)) {
			stats.filtered++;
			continue;
		}
		// Mirrored session histories retain the original turn time. Hash the full
		// prompt locally; the other layers only get the filtered, bounded excerpt.
		const key = createHash("sha256")
			.update(client)
			.update(String(Math.floor(+date / 1000)))
			.update(input)
			.digest("hex");
		if (stats.keys.has(key)) {
			stats.duplicate++;
			continue;
		}
		stats.keys.add(key);
		ctx.emit(key, "AI 对话", date, 0, `${client} · 本人提问`, text);
	}
}
export async function ai(ctx) {
	const stats = {
		signal: ctx.signal,
		roots: 0,
		missed: 0,
		invalid: 0,
		large: 0,
		subagents: 0,
		filtered: 0,
		duplicate: 0,
		keys: new Set(),
	};
	let files = 0;
	for (const root of [".codex/sessions", ".codex/archived_sessions", ".claude/projects"]) {
		const codex = root.startsWith(".codex");
		for await (const file of walk(join(realpathSync(homedir()), root), stats)) {
			const name = basename(file);
			if (!(codex ? /^rollout-.*\.jsonl$/ : /^[\da-f-]{36}\.jsonl$/i).test(name)) continue;
			try {
				await indexFile(file, codex, stats, ctx);
			} catch {
				ctx.signal?.throwIfAborted();
				stats.missed++;
			}
			if (++files % 25 === 0) ctx.onProgress(`AI 对话 · 已检查 ${files} 个文件，保留 ${stats.keys.size} 条本人提问`);
		}
	}
	return {
		status: stats.roots ? "partial" : "unavailable",
		note: `Codex、Claude Code 检查 ${files} 个会话文件，排除 ${stats.subagents} 个子任务。保留 ${stats.keys.size} 条可辨认的本人中文文字提问摘录，折叠重复 ${stats.duplicate} 条，过滤敏感或无效输入 ${stats.filtered} 条。跳过超 2 MiB 记录 ${stats.large} 条，异常 ${stats.invalid + stats.missed} 处。`,
	};
}
