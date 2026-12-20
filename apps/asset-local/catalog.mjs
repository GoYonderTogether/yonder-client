import { realpathSync } from "node:fs";
import { lstat, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

const home = realpathSync(homedir());
const forbidden =
	/密码|账号|验证码|口令|秘钥|密钥|凭证|授权码|邀请码|令牌|助记词|银行卡|身份证|私钥|收款码|激活码|恢复码|签名密钥|签名证书|证件|隐私|账户|备份码|passport|payment|password|credential|private.?key|sensitive|keychain|authorization|cookie|bearer|otp|token|secret|api.?key|vault|webhook|login|pin.?code|https?:|www\.|[\\/@=<>\p{Cc}]|[\da-z_+-]{18,}|\d{4,}|[\da-z]{5,}\.[\da-z]{5,}\./iu;

export function clean(s) {
	if (typeof s !== "string" || s.length > 1000) return "";
	const line = s.trim().replace(/\s+/g, " ");
	if (
		forbidden.test(line) ||
		/(?:\d[ .-]?){4}|(?:[A-Za-z0-9_+-]{6,}\s+){4}|[A-Za-z0-9]{3,}[-_][A-Za-z0-9]{6,}|(?:[a-zA-Z].*\d|\d.*[a-zA-Z])/.test(
			line,
		) ||
		!/\p{Script=Han}/u.test(line) ||
		line.length < 6
	)
		return "";
	return line.slice(0, 160);
}
function safeName(s) {
	const name = s.replace(/(?<!\d)(?:19|20)\d{2}[-_.]?(?:0[1-9]|1[0-2])[-_.]?(?:[0-2]\d|3[01])(?!\d)/g, "年");
	return !forbidden.test(name) && s.length < 100 ? s : "";
}

const excluded =
	/^(?:node_modules|vendor|target|dist|build|cache|coverage|__pycache__|deriveddata|library|archive|worktrees|pods|backups?|credentials?|qq|wechat|wechat-context|微信|聊天记录|备份|WeChat Files|Tencent Files|Weixin Files|QQ Files|QQ Files Backup)$|\.(?:app|bundle|framework|photoslibrary)$/i;
const docRoots = ["Desktop", "Documents", "WorkBuddy AI"];
const rootLabels = { Desktop: "桌面", Documents: "文稿", "WorkBuddy AI": "WorkBuddy", Notes: "笔记" };

export async function resolveDocumentRoot(documentRoot) {
	if (typeof documentRoot !== "string" || !documentRoot || documentRoot.includes("\0")) throw new Error("指定目录无效");
	const target = documentRoot.length > 1 ? documentRoot.replace(/\/+$/, "") : documentRoot;
	if (!isAbsolute(target) || resolve(target) !== target) throw new Error("指定目录无效");
	let match = null;
	for (const root of docRoots) {
		const base = join(home, root);
		const rel = relative(base, target);
		if (rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`))) {
			match = { root, base, rel };
			break;
		}
	}
	if (!match) throw new Error("指定目录超出授权范围");
	const parts = match.rel ? match.rel.split(sep) : [];
	for (const part of parts) {
		if (!part || part.startsWith(".") || excluded.test(part)) throw new Error("指定目录位于排除路径");
	}
	let current = home;
	for (const part of [match.root, ...parts]) {
		current = join(current, part);
		let st;
		try {
			st = await lstat(current);
		} catch {
			throw new Error("指定目录不存在或不可访问");
		}
		if (st.isSymbolicLink()) throw new Error("指定目录不允许包含符号链接");
		if (!st.isDirectory()) throw new Error("指定路径不是目录");
	}
	let real;
	try {
		real = await realpath(target);
	} catch {
		throw new Error("指定目录不存在或不可访问");
	}
	if (real !== target) throw new Error("指定目录不允许包含符号链接");
	return { path: real, label: rootLabels[match.root] };
}

export async function* walk(root, ctx, depth = 0) {
	ctx.signal?.throwIfAborted();
	let list;
	try {
		if (depth === 0 && (await realpath(root)) !== root) {
			ctx.missed++;
			return;
		}
		const st = await lstat(root);
		if (!st.isDirectory()) return;
		list = await readdir(root, { withFileTypes: true });
	} catch (e) {
		if (e.code !== "ENOENT") ctx.missed++;
		return;
	}
	if (depth === 0) ctx.roots++;
	for (const ent of list) {
		if (ent.name.startsWith(".") || ent.isSymbolicLink()) continue;
		const file = join(root, ent.name);
		if (ent.isDirectory()) {
			if (depth >= 32 || excluded.test(ent.name)) continue;
			yield* walk(file, ctx, depth + 1);
		} else if (ent.isFile()) yield file;
	}
}
const docs = new Set(
	".doc .docx .xlsx .xls .pdf .key .numbers .pages .ppt .pptx .md .rtf .txt .odt .odp .ods .epub".split(" "),
);
const audio = new Set(".m4a .mp3 .wav .ogg .aac .aif .aiff .flac .opus .caf".split(" "));
async function filesystem(ctx, scope) {
	const voice = scope === "recordings",
		notesOnly = scope === "notes";
	const scoped = !voice && !notesOnly && ctx.documentRoot !== undefined;
	const scopedRoot = scoped ? await resolveDocumentRoot(ctx.documentRoot) : null;
	ctx.signal?.throwIfAborted();
	const scan = { signal: ctx.signal, roots: 0, missed: 0 };
	const entries = scopedRoot
		? [{ path: scopedRoot.path, label: scopedRoot.label }]
		: (voice
				? ["Library/Group Containers/group.com.apple.VoiceMemos.shared/Recordings", "Recordings", "Music/Voice Memos"]
				: notesOnly
					? ["Notes"]
					: docRoots
			).map((root) => ({ path: join(home, root), label: voice ? "录音" : rootLabels[root] }));
	const types = voice ? audio : docs;
	const kind = voice ? "录音" : notesOnly ? "笔记" : "工作文件";
	for (const { path: rootPath, label } of entries) {
		for await (const path of walk(rootPath, scan)) {
			const ext = extname(path).toLowerCase();
			if (!types.has(ext)) continue;
			ctx.signal?.throwIfAborted();
			const stat = await lstat(path).catch(() => null);
			if (!stat?.isFile()) {
				scan.missed++;
				continue;
			}
			const name = safeName(basename(path));
			ctx.emit([stat.dev, stat.ino].join(":"), kind, stat.mtime, stat.size, `${label} · ${name || kind + ext}`);
		}
	}
	return {
		status: scan.roots ? (scan.missed ? "partial" : "ready") : "unavailable",
		note:
			(voice
				? "语音备忘录及录音目录"
				: notesOnly
					? "仅本机 Notes 目录"
					: scopedRoot
						? "仅指定目录"
						: "桌面、文稿及 WorkBuddy 目录") +
			" · 仅文件名和修改时间，跳过隐藏、构建及归档目录" +
			(scan.missed ? ` · ${scan.missed} 处不可访问` : ""),
	};
}
export const recordings = (ctx) => filesystem(ctx, "recordings");
export const documents = (ctx) => filesystem(ctx, "documents");
export const notes = (ctx) => filesystem(ctx, "notes");
