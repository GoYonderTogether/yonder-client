import { createHash, randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { resolveDocumentRoot } from "../../asset-local/catalog.mjs";
import { apiRequest, configPath } from "./config.mjs";

const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const MAX_CODE_BYTES = 256;

function pairTokenPath(origin, root) {
	const digest = createHash("sha256")
		.update(JSON.stringify([origin, root]))
		.digest("hex")
		.slice(0, 32);
	return path.join(path.dirname(configPath()), `inventory-pair-${digest}.json`);
}

function assertDistinctTokenPath(target) {
	if (path.resolve(target) === path.resolve(configPath())) {
		throw new Error("配对令牌文件路径不得与普通配置文件冲突。");
	}
}

function parseStrictOrigin(server) {
	if (
		typeof server !== "string" ||
		!server ||
		server !== server.trim() ||
		/[\\@?#]/.test(server) ||
		!URL.canParse(server)
	) {
		throw new Error("配对盘点需要有效的 --server 源地址（HTTPS 或本机回环 HTTP origin）。");
	}
	const url = new URL(server);
	const loopback = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	if (
		(url.protocol !== "https:" && !loopback) ||
		url.origin === "null" ||
		url.username ||
		url.password ||
		url.pathname !== "/"
	) {
		throw new Error("配对盘点 --server 仅支持严格 HTTPS 或本机回环 HTTP origin（不含路径、参数或凭据）。");
	}
	return url.origin;
}

function isValidDocumentsSnapshot(snapshot) {
	return (
		Boolean(snapshot) &&
		Array.isArray(snapshot.months) &&
		snapshot.months.length > 0 &&
		snapshot.months.every((row) => row?.kind === "doc") &&
		Array.isArray(snapshot.partial) &&
		snapshot.partial.length === 0 &&
		Array.isArray(snapshot.unavailable) &&
		snapshot.unavailable.length === 0
	);
}

async function readPairCode(input = process.stdin) {
	if (input.isTTY) throw new Error("配对码仅支持通过标准输入管道传入。");
	const chunks = [];
	let size = 0;
	for await (const chunk of input) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		size += buf.length;
		if (size > MAX_CODE_BYTES) throw new Error("配对码输入过长。");
		chunks.push(buf);
	}
	const code = Buffer.concat(chunks).toString("utf8").trim();
	if (!code) throw new Error("标准输入未提供配对码。");
	if (!SECRET_PATTERN.test(code)) throw new Error("配对码格式无效。");
	return code;
}

function assertInteractiveTTY(input = process.stdin, output = process.stderr) {
	if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== "function") {
		throw new Error("--pair 仅支持在交互式终端中运行。");
	}
}

async function readPairCodeInteractive({ origin, root, input = process.stdin, output = process.stderr }) {
	assertInteractiveTTY(input, output);
	const wasRaw = Boolean(input.isRaw);
	const wasFlowing = input.readableFlowing === true;
	try {
		if (!wasRaw) input.setRawMode(true);
	} catch {
		throw new Error("无法启用隐藏输入，已取消配对。");
	}
	const safeRoot = root.replace(/[\p{Cc}]/gu, "?");
	try {
		output.write(
			[
				"即将发起交互式配对盘点（扫描前确认）：",
				`  服务源: ${origin}`,
				`  范围: documents（已解析目录: ${safeRoot}）`,
				"  上传内容: 仅文档按月计数，不含正文、文件名或路径",
				"  持久化: 配对成功后保存专用令牌，后续通过 --paired-sync 持续同步该目录计数",
				"请粘贴 43 位短时配对码并按回车确认（隐藏输入；留空或 Ctrl-C 取消）。",
				"配对码（隐藏）: ",
			].join("\r\n"),
		);
	} catch (error) {
		try {
			if (!wasRaw) input.setRawMode(false);
		} catch {}
		throw error;
	}
	return await new Promise((resolve, reject) => {
		const decoder = new StringDecoder("utf8");
		const chars = [];
		let totalBytes = 0;
		let esc = "";
		let done = false;
		const cleanup = () => {
			if (done) return false;
			done = true;
			chars.length = 0;
			esc = "";
			input.off("data", onData);
			input.off("end", onCancel);
			input.off("close", onCancel);
			input.off("error", onError);
			process.off("SIGINT", onCancel);
			if (!wasFlowing) input.pause();
			try {
				if (!wasRaw) input.setRawMode(false);
			} catch {}
			try {
				output.write("\n");
			} catch {}
			return true;
		};
		const fail = (error) => {
			if (cleanup()) reject(error);
		};
		const onCancel = () => fail(new Error("已取消配对。"));
		const onError = () => fail(new Error("读取配对码失败。"));
		const onData = (chunk) => {
			if (done) return;
			const bytes = typeof chunk === "string" ? Buffer.byteLength(chunk, "utf8") : chunk.length;
			totalBytes += bytes;
			if (totalBytes > MAX_CODE_BYTES) {
				fail(new Error("配对码输入过长。"));
				return;
			}
			const text = typeof chunk === "string" ? chunk : decoder.write(chunk);
			for (const ch of text) {
				if (ch === "\x03" || ch === "\x04") {
					onCancel();
					return;
				}
				if (esc) {
					if (esc === "\x1b") {
						esc = ch === "[" ? "\x1b[" : "";
					} else {
						esc += ch;
						if ((ch >= "@" && ch <= "~") || esc.length > 32) esc = "";
					}
					continue;
				}
				if (ch === "\x1b") {
					esc = "\x1b";
					continue;
				}
				if (ch === "\r" || ch === "\n") {
					const code = chars.join("").trim();
					if (!code) {
						onCancel();
						return;
					}
					if (!SECRET_PATTERN.test(code)) {
						fail(new Error("配对码格式无效。"));
						return;
					}
					if (cleanup()) resolve(code);
					return;
				}
				if (ch === "\x7f" || ch === "\x08") {
					chars.pop();
					continue;
				}
				if (ch === "\x15") {
					chars.length = 0;
					continue;
				}
				chars.push(ch);
			}
		};
		input.on("data", onData);
		input.on("end", onCancel);
		input.on("close", onCancel);
		input.on("error", onError);
		process.on("SIGINT", onCancel);
		if (input.readableFlowing === false) input.resume();
	});
}

async function assertWritableBinding(target, origin, root) {
	let info;
	try {
		info = await lstat(target);
	} catch (error) {
		if (error.code === "ENOENT") return;
		throw new Error("配对令牌文件不可访问。");
	}
	if (info.isSymbolicLink() || !info.isFile()) throw new Error("配对令牌文件无效。");
	let record;
	try {
		record = JSON.parse(await readFile(target, "utf8"));
	} catch {
		throw new Error("配对令牌文件已损坏，拒绝覆盖。");
	}
	if (!record || record.version !== 1 || record.serverOrigin !== origin || record.documentRoot !== root) {
		throw new Error("已有配对令牌绑定了不同的服务源或目录，拒绝覆盖。");
	}
}

async function savePairToken(target, record) {
	const dir = path.dirname(target);
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const tmp = path.join(dir, `.inventory-pair.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
	try {
		await writeFile(tmp, `${JSON.stringify(record)}\n`, { mode: 0o600, flag: "wx" });
		if (process.platform !== "win32") await chmod(tmp, 0o600);
		await rename(tmp, target);
	} catch (error) {
		await rm(tmp, { force: true }).catch(() => {});
		throw error;
	}
}

async function loadPairToken(target, origin, root) {
	let info;
	try {
		info = await lstat(target);
	} catch {
		throw new Error("未找到配对令牌文件，请先使用 --pair-stdin 完成配对。");
	}
	if (info.isSymbolicLink() || !info.isFile()) throw new Error("配对令牌文件无效。");
	if (process.platform !== "win32" && (info.mode & 0o077) !== 0) {
		throw new Error("配对令牌文件权限过于宽松，已拒绝读取。");
	}
	let record;
	try {
		record = JSON.parse(await readFile(target, "utf8"));
	} catch {
		throw new Error("配对令牌文件已损坏。");
	}
	if (
		!record ||
		record.version !== 1 ||
		record.serverOrigin !== origin ||
		record.documentRoot !== root ||
		typeof record.token !== "string" ||
		!SECRET_PATTERN.test(record.token)
	) {
		throw new Error("配对令牌与当前服务源或目录不匹配。");
	}
	return record.token;
}

function statusSuffix(error) {
	return Number.isInteger(error?.status) ? `（HTTP ${error.status}）` : "";
}

async function redeemCode(origin, code) {
	let redeemed;
	try {
		redeemed = await apiRequest(origin, "/v1/memory/inventory-pair/redeem", {
			method: "POST",
			body: { code },
			redirect: "error",
		});
	} catch (error) {
		throw new Error(`配对兑换失败${statusSuffix(error)}，请检查服务地址和配对状态。`);
	}
	const token = redeemed?.token;
	if (typeof token !== "string" || !SECRET_PATTERN.test(token)) {
		throw new Error("服务端返回的配对令牌格式无效。");
	}
	return token;
}

async function uploadSnapshot(origin, token, snapshot) {
	let result;
	try {
		result = await apiRequest(origin, "/v1/memory/inventory-pair/snapshot", {
			method: "PUT",
			token,
			body: snapshot,
			redirect: "error",
		});
	} catch (error) {
		throw new Error(`配对盘点上传失败${statusSuffix(error)}，请检查服务地址和配对状态。`);
	}
	if (result?.ok !== true) throw new Error("配对盘点上传未确认成功。");
}

export async function syncPairedInventory({ server, documentRoot, pair = false, pairStdin, scanDocuments }) {
	if (pair && pairStdin) throw new Error("--pair 与 --pair-stdin 不得同时使用。");
	const origin = parseStrictOrigin(server);
	const { path: root } = await resolveDocumentRoot(documentRoot);
	const target = pairTokenPath(origin, root);
	assertDistinctTokenPath(target);
	if (pair || pairStdin) {
		if (pair) assertInteractiveTTY();
		await assertWritableBinding(target, origin, root);
		const code = pair ? await readPairCodeInteractive({ origin, root }) : await readPairCode();
		const snapshot = await scanDocuments();
		if (!isValidDocumentsSnapshot(snapshot)) {
			throw new Error("指定工作文件目录未产生有效且非空的成功计数，未上传。");
		}
		const token = await redeemCode(origin, code);
		await uploadSnapshot(origin, token, snapshot);
		await savePairToken(target, {
			version: 1,
			serverOrigin: origin,
			documentRoot: root,
			token,
			pairedAt: new Date().toISOString(),
		});
		return snapshot;
	}
	const token = await loadPairToken(target, origin, root);
	const snapshot = await scanDocuments();
	if (!isValidDocumentsSnapshot(snapshot)) {
		throw new Error("指定工作文件目录未产生有效且非空的成功计数，未上传。");
	}
	await uploadSnapshot(origin, token, snapshot);
	return snapshot;
}
