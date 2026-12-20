import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { clean } from "./catalog.mjs";
import { scan } from "./sources.mjs";

test("owner excerpts drop sensitive strings and discard long or empty input", () => {
	assert.equal(clean("我最近需要盘点自己的个人资料"), "我最近需要盘点自己的个人资料");
	for (const s of [
		"临时验证码是六位数字",
		"我的密钥需要保密",
		"今天的网址 https://example.org",
		"请看 /tmp/private",
		"不要传 1-2-3-4",
		"太长了".repeat(400),
		"",
	])
		assert.equal(clean(s), "");
});
test("reject unknown sources and abort before any enumeration", async () => {
	const unexpected = () => assert.fail("unexpected access");
	await assert.rejects(scan(["other"], { onProgress: unexpected, onItem: unexpected }), /未知来源/);
	await assert.rejects(scan(["notes"], { signal: AbortSignal.abort(), onProgress: unexpected, onItem: unexpected }), {
		name: "AbortError",
	});
});
test("note-only and document-only inventories stay disjoint, never read through links or expose paths", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "asset-local-"));
	t.after(() => rm(root, { force: true, recursive: true }));
	for (const name of ["Notes", "Documents", "Desktop"]) await mkdir(join(root, name));
	await writeFile(join(root, "Notes", "笔记.md"), "body");
	await writeFile(join(root, "Documents", "工作.pdf"), "body");
	await writeFile(join(root, "Notes", ".hidden.md"), "body");
	await symlink(join(root, "Documents"), join(root, "Notes", "skip"));
	const script = `
 import {scan} from "./sources.mjs"
 let out=[]
 for(const id of ["notes","documents"]){
 await scan([id,id],{onItem:item=>out.push(item)})}
 console.log(JSON.stringify(out))`;
	const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script], {
		env: { HOME: root },
		cwd: import.meta.dirname,
	});
	const result = JSON.parse(stdout);
	assert.deepEqual(
		result.map((i) => i.source),
		["notes", "documents"],
	);
	assert.ok(!stdout.includes("body") && !stdout.includes(root));
});
test("full AI log streaming includes later human turns and excludes system, tools, subagents, mirrors and credentials", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "asset-local-ai-"));
	t.after(() => rm(root, { force: true, recursive: true }));
	const sessions = join(root, ".codex/sessions/2026/12/19");
	const claude = join(root, ".claude/projects/example");
	for (const dir of [sessions, claude]) await mkdir(dir, { recursive: true });
	const stamp = "2026-12-19T12:45:00Z";
	const meta = { type: "session_meta", payload: { id: "session" } };
	const turn = (message) => ({ type: "event_msg", timestamp: stamp, payload: { type: "user_message", message } });
	const encode = (rows) => rows.map((row) => JSON.stringify(row)).join("\n");
	const first = turn("第一次本人提问");
	const later = turn("我真的有另一个问题");
	const large = { type: "other", long: "x".repeat(3 * 1024 * 1024) };
	const modern = {
		type: "event_msg",
		timestamp: stamp,
		payload: {
			type: "item_completed",
			item: { type: "UserMessage", content: [{ type: "text", text: "新版本的一条问题" }] },
		},
	};
	await writeFile(
		join(sessions, "rollout-one.jsonl"),
		encode([meta, first, large, turn("验证码不应被使用"), turn("Message Type: 我是协作机器人"), modern, later]),
	);
	await writeFile(join(sessions, "rollout-copy.jsonl"), encode([meta, later]));
	await writeFile(
		join(sessions, "rollout-child.jsonl"),
		encode([{ type: "session_meta", payload: { id: "child", source: { subagent: true } } }, turn("子任务不应被读取")]),
	);
	const user = {
		timestamp: stamp,
		type: "user",
		turnOrigin: "human",
		message: { role: "user", content: "我在这里讨论旅行" },
	};
	await writeFile(
		join(claude, "00000000-0000-0000-0000-000000000000.jsonl"),
		encode([
			user,
			{ ...user, isMeta: true, message: { role: "user", content: "系统注入的消息" } },
			{ ...user, message: { role: "user", content: [{ type: "tool_result", text: "仅有工具结果" }] } },
			{ ...user, message: { role: "user", content: [{ type: "text", text: "我打算研究历史资料" }] } },
		]),
	);
	const script = `
 import {scan} from "./sources.mjs"
 const texts=[]
 await scan(["ai"],{onItem:item=>texts.push(item.text),onSource:({note})=>console.log(JSON.stringify({note,texts}))})
`;
	const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script], {
		env: { HOME: root },
		cwd: import.meta.dirname,
	});
	const { note, texts } = JSON.parse(stdout);
	assert.deepEqual(
		texts.sort(),
		["第一次本人提问", "新版本的一条问题", "我真的有另一个问题", "我在这里讨论旅行", "我打算研究历史资料"].sort(),
	);
	assert.match(note, /折叠重复 1 条/);
	assert.match(note, /超 2 MiB 记录 1 条/);
});
