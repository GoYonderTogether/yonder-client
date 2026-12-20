import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { basename, extname, isAbsolute, relative, sep } from "node:path";
import { resolveDocumentRoot, walk } from "../../asset-local/catalog.mjs";

export const MAX_EXCERPT_PAYLOAD_BYTES = 8 * 1024 * 1024;

const ALLOWED_EXTS = new Set([".md", ".txt"]);
const MAX_TITLE_LENGTH = 240;
const MAX_LINE_LENGTH = 4000;
const CHUNK_SIZE = 64 * 1024;
const OPEN_FLAGS = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0) | (fsConstants.O_NONBLOCK || 0);

const CONTROL_ANY = /\p{Cc}/u;
const CONTROL_NO_TAB = /(?!\t)\p{Cc}/u;
const EXCLUDED_DIRS =
	/^(?:node_modules|vendor|target|dist|build|cache|coverage|__pycache__|deriveddata|library|archive|worktrees|pods|backups?|credentials?|qq|wechat|wechat-context|微信|聊天记录|备份|WeChat Files|Tencent Files|Weixin Files|QQ Files|QQ Files Backup)$|\.(?:app|bundle|framework|photoslibrary)$/i;
const SENSITIVE_FILENAME =
	/(?:^|[\s._-])(?:passwords?|passwds?|passphrases?|secrets?|credentials?|api[-_]?keys?|private[-_]?keys?|access[-_]?keys?|secret[-_]?keys?|client[-_]?secrets?|auth[-_]?tokens?|access[-_]?tokens?|refresh[-_]?tokens?|session[-_]?tokens?|bot[-_]?tokens?|id_rsa|id_dsa|id_ecdsa|id_ed25519|keychain|mnemonics?|seed[-_]?phrase|recovery[-_]?codes?|backup[-_]?codes?|dotenv|netrc|htpasswd|kubeconfig|service[-_]?account|wallet|tokens?)(?:$|[\s._-])|^(?:keys?|private|auth|cookies?|pii)\.(?:md|txt)$|密码|口令|秘钥|密钥|私钥|凭证|凭据|助记词|恢复码|备份码|银行卡|身份证|护照|验证码|授权码|令牌|隐私/i;
const PEM_BEGIN = /-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY|ENCRYPTED|CERTIFICATE|OPENSSH|PGP|RSA|EC|DSA)/i;
const PEM_END = /-----END [A-Z0-9 ]*(?:PRIVATE KEY|ENCRYPTED|CERTIFICATE|OPENSSH|PGP|RSA|EC|DSA)/i;
const TOKEN_PREFIX =
	/(?:\bsk[-_](?:proj|ant|live|test|[A-Za-z0-9])[-_A-Za-z0-9]{16,}|\b(?:pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|\bgh[pousr]_[A-Za-z0-9_]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bglpat-[A-Za-z0-9_-]{16,}|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{30,}|\bya29\.[0-9A-Za-z_-]{20,}|\bxox[baprs]-[0-9A-Za-z-]{16,}|\bhf_[A-Za-z0-9]{20,}|\bnpm_[A-Za-z0-9]{20,}|\bpypi-[A-Za-z0-9_-]{20,}|\b(?:LTAI|AKID)[0-9A-Za-z]{16,}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
const AUTH_OR_URL_SECRET =
	/(?:authorization|proxy-authorization|set-cookie|cookie)\s*[:=]|\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}|[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@|[?&](?:token|access_?token|refresh_?token|api_?key|secret|password|passwd|pwd|auth|signature|sig|x-amz-signature|client_?secret|private_?key)=/i;
const ENV_SECRET =
	/^\s*(?:export\s+)?[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASS|PWD|CRED|AUTH|CERT|PRIVATE|SIGNATURE|SALT|PEPPER|COOKIE|SESSION|DSN)(?:_[A-Z0-9_]*)?\s*[:=]|^\s*(?:[a-z0-9_-]*[-_])?(?:api_?key|access_?key|secret_?key|private_?key|auth_?token|access_?token|refresh_?token|client_?secret|passwd|pwd|passphrase|signature|cookie|session_?id|dsn)\s*[:=]/;
const SENSITIVE_KEYWORD =
	/\b(?:passwords?|passwds?|passphrases?|secrets?|credentials?|tokens?|private[-_\s]?(?:keys?|data|info|cred\w*|cert\w*|pem)|api[-_\s]?keys?|access[-_\s]?keys?|secret[-_\s]?keys?|signing[-_\s]?keys?|ssh[-_\s]?keys?|encryption[-_\s]?keys?|master[-_\s]?keys?|recovery[-_\s]?keys?|license[-_\s]?keys?|aws[-_\s]?(?:access|secret)\w*|gcp[-_\s]?key|azure[-_\s]?key|keychains?|authorization|cookies?|bearer|otps?|totp|2fa|mfa|vault|webhooks?|pin[-_\s]?codes?|mnemonics?|seed[-_\s]?phrases?|recovery[-_\s]?codes?|backup[-_\s]?codes?|passports?|social\s*security|ssn|credit\s*card|bank\s*account|routing\s*number|iban|cvv|cvc|home\s*address|date\s*of\s*birth|dob)\b|\b[a-z0-9_]*(?:password|passwd|secret|token|credential|apikey|privatekey|accesskey|secretkey|passphrase)\b|\b(?:private|key)\s*[:=]|密码|口令|秘钥|密钥|私钥|凭证|凭据|助记词|恢复码|备份码|授权码|验证码|令牌|签名密钥|签名证书|收款码|激活码|账户|账号|银行卡|身份证|护照|证件号|手机号|联系电话|家庭住址|收货地址|社保号|隐私/iu;
const PII_PATTERN =
	/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|(?<!\d)(?:\+?86[\s-]?)?1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}(?!\d)|(?<!\d)(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])\d{3,4}[\s.-]\d{4}(?!\d)|(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)|(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)|(?<!\d)(?:\d[\s-]?){13,19}(?!\d)|(?<!\d)(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?!\d)/;

function relativeInside(root, target) {
	const rel = relative(root, target);
	if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) return null;
	return rel;
}

function hasUnsafePathSegments(rel) {
	const parts = rel.split(sep);
	for (let i = 0; i < parts.length; i++) {
		const part = parts[i];
		if (!part || part === "." || part === ".." || part.startsWith(".")) return true;
		if (i < parts.length - 1 && EXCLUDED_DIRS.test(part)) return true;
	}
	return false;
}

function shannonEntropy(str) {
	const counts = new Map();
	for (const ch of str) counts.set(ch, (counts.get(ch) || 0) + 1);
	let entropy = 0;
	for (const count of counts.values()) {
		const p = count / str.length;
		entropy -= p * Math.log2(p);
	}
	return entropy;
}

function hasHighEntropyToken(line) {
	const matches = line.match(/[A-Za-z0-9+/=_-]{16,}/g);
	if (!matches) return false;
	for (const raw of matches) {
		const token = raw.replace(/=+$/, "");
		if (token.length < 16) continue;
		const entropy = shannonEntropy(token);
		if (/^[0-9a-f]+$/i.test(token) && token.length >= 24 && entropy >= 3.0) return true;
		const hasLower = /[a-z]/.test(token);
		const hasUpper = /[A-Z]/.test(token);
		const hasDigit = /\d/.test(token);
		const hasB64 = /[+/]/.test(token);
		const classes = Number(hasLower) + Number(hasUpper) + Number(hasDigit) + Number(hasB64);
		if (classes >= 3 && entropy >= 3.5) return true;
		if (hasDigit && (hasLower || hasUpper) && entropy >= 3.7) return true;
		if (classes >= 2 && token.length >= 20 && entropy >= 3.9) return true;
		if (classes >= 2 && token.length >= 24 && entropy >= 3.7) return true;
		if (token.length >= 32 && entropy >= 4.0) return true;
		if (/^[A-Za-z0-9+/]+$/.test(token) && token.length >= 24 && entropy >= 3.8) return true;
	}
	return false;
}

function isSensitiveLine(line) {
	return (
		TOKEN_PREFIX.test(line) ||
		AUTH_OR_URL_SECRET.test(line) ||
		ENV_SECRET.test(line) ||
		SENSITIVE_KEYWORD.test(line) ||
		PII_PATTERN.test(line) ||
		hasHighEntropyToken(line)
	);
}

const DATE_PREFIX = /^(?:19|20)\d{2}[-_.]?(?:0[1-9]|1[0-2])[-_.]?(?:0[1-9]|[12]\d|3[01])(?:[-_.\s]+|$)/;
const NORMAL_DASHED_SLUG =
	/^(?:[a-z]+|[A-Z][a-z]+|[qvQV]\d{1,2}|\d{1,2})(?:-(?:[a-z]+|[A-Z][a-z]+|[qvQV]\d{1,2}|\d{1,2}))+$/;

function isSensitiveTitle(title) {
	if (SENSITIVE_FILENAME.test(title)) return true;
	const ext = extname(title);
	const stem = ext ? title.slice(0, -ext.length) : title;
	const stripped = stem.replace(DATE_PREFIX, "");
	if (!stripped) return false;
	if (
		TOKEN_PREFIX.test(stripped) ||
		AUTH_OR_URL_SECRET.test(stripped) ||
		ENV_SECRET.test(stripped) ||
		SENSITIVE_KEYWORD.test(stripped) ||
		PII_PATTERN.test(stripped)
	) {
		return true;
	}
	if (NORMAL_DASHED_SLUG.test(stripped)) return false;
	return hasHighEntropyToken(stripped);
}

function hasBinaryControlBytes(buf) {
	let ctrl = 0;
	for (let i = 0; i < buf.length; i++) {
		const b = buf[i];
		if (b === 0) return { nul: true, ctrl: 0 };
		if ((b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) || b === 0x7f) ctrl++;
	}
	return { nul: false, ctrl };
}

function excerptId(relPosix, line, text) {
	return createHash("sha256")
		.update(JSON.stringify([relPosix, line, text]))
		.digest("hex");
}

function oversizeError(stats) {
	const summary = stats
		? `（包含 ${stats.included} 行，忽略 ${stats.linesOmitted} 行，跳过 ${stats.filesSkipped} 个文件）`
		: "";
	const error = new Error(`文档摘录负载超过 8 MiB 传输限制${summary}，未兑换或上传。`);
	error.code = "EXCERPT_PAYLOAD_TOO_LARGE";
	return error;
}

export function assertExcerptPayloadSize(inventory, excerpts, stats) {
	const bytes = Buffer.byteLength(JSON.stringify({ inventory, excerpts }), "utf8");
	if (bytes > MAX_EXCERPT_PAYLOAD_BYTES) throw oversizeError(stats);
	return bytes;
}

async function readSafeFileExcerpts(fh, relPosix, title, signal, baseBytes = 0, stats = null) {
	const decoder = new TextDecoder("utf-8", { fatal: true });
	const buf = Buffer.allocUnsafe(CHUNK_SIZE);
	const items = [];
	let omitted = 0;
	let fileBytes = 0;
	let totalBytes = 0;
	let ctrlBytes = 0;
	let remainder = "";
	let lineNo = 0;
	let inPemBlock = false;
	const handleLine = (rawLine) => {
		lineNo++;
		const text = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
		if (!text.trim()) return;
		if (PEM_BEGIN.test(text)) {
			inPemBlock = true;
			omitted++;
			return;
		}
		if (inPemBlock) {
			if (PEM_END.test(text)) inPemBlock = false;
			omitted++;
			return;
		}
		if (text.length > MAX_LINE_LENGTH || CONTROL_NO_TAB.test(text) || isSensitiveLine(text)) {
			omitted++;
			return;
		}
		const item = { id: excerptId(relPosix, lineNo, text), title, line: lineNo, text };
		const nextBytes = fileBytes + Buffer.byteLength(JSON.stringify(item), "utf8") + 1;
		if (baseBytes + nextBytes > MAX_EXCERPT_PAYLOAD_BYTES) {
			throw oversizeError({
				included: (stats?.included ?? 0) + items.length,
				linesOmitted: (stats?.linesOmitted ?? 0) + omitted,
				filesSkipped: stats?.filesSkipped ?? 0,
			});
		}
		fileBytes = nextBytes;
		items.push(item);
	};
	for (;;) {
		signal?.throwIfAborted();
		const { bytesRead } = await fh.read(buf, 0, CHUNK_SIZE, null);
		if (bytesRead === 0) break;
		const chunk = buf.subarray(0, bytesRead);
		const scan = hasBinaryControlBytes(chunk);
		if (scan.nul) return { binary: true };
		totalBytes += bytesRead;
		ctrlBytes += scan.ctrl;
		if (ctrlBytes >= 4 || (ctrlBytes > 0 && ctrlBytes / totalBytes > 0.01)) return { binary: true };
		let decoded;
		try {
			decoded = decoder.decode(chunk, { stream: true });
		} catch {
			return { binary: true };
		}
		const combined = remainder + decoded;
		const lines = combined.split("\n");
		remainder = lines.pop();
		for (const line of lines) handleLine(line);
	}
	let tail;
	try {
		tail = decoder.decode();
	} catch {
		return { binary: true };
	}
	const last = remainder + tail;
	if (last.length > 0) {
		const lines = last.split("\n");
		for (let i = 0; i < lines.length; i++) {
			if (i === lines.length - 1 && lines[i] === "") break;
			handleLine(lines[i]);
		}
	}
	return { binary: false, items, omitted, bytes: fileBytes };
}

export async function collectDocumentExcerpts(documentRoot, { signal } = {}) {
	const { path: root } = await resolveDocumentRoot(documentRoot);
	signal?.throwIfAborted();
	const walkCtx = { signal, roots: 0, missed: 0 };
	const excerpts = [];
	const stats = {
		included: 0,
		filesScanned: 0,
		filesSkipped: 0,
		linesOmitted: 0,
		binaryFiles: 0,
		unsafeFiles: 0,
	};
	let approxBytes = 0;
	for await (const file of walk(root, walkCtx)) {
		signal?.throwIfAborted();
		if (!ALLOWED_EXTS.has(extname(file).toLowerCase())) continue;
		const rel = relativeInside(root, file);
		if (!rel || hasUnsafePathSegments(rel)) {
			stats.unsafeFiles++;
			stats.filesSkipped++;
			continue;
		}
		const title = basename(file);
		if (
			!title ||
			title.length > MAX_TITLE_LENGTH ||
			title.includes("\\") ||
			CONTROL_ANY.test(title) ||
			isSensitiveTitle(title)
		) {
			stats.filesSkipped++;
			continue;
		}
		let currentRoot;
		try {
			currentRoot = await realpath(root);
		} catch {
			throw new Error("指定目录已不可访问，已终止摘录采集。");
		}
		if (currentRoot !== root) throw new Error("指定目录边界已变更，已终止摘录采集。");
		let st;
		try {
			st = await lstat(file);
		} catch {
			stats.filesSkipped++;
			continue;
		}
		if (st.isSymbolicLink() || !st.isFile() || st.nlink !== 1) {
			stats.unsafeFiles++;
			stats.filesSkipped++;
			continue;
		}
		let realFile;
		try {
			realFile = await realpath(file);
		} catch {
			stats.filesSkipped++;
			continue;
		}
		if (realFile !== file || !relativeInside(root, realFile)) {
			stats.unsafeFiles++;
			stats.filesSkipped++;
			continue;
		}
		let fh;
		try {
			fh = await open(file, OPEN_FLAGS);
			const fst = await fh.stat();
			if (!fst.isFile() || fst.nlink !== 1 || fst.dev !== st.dev || fst.ino !== st.ino) {
				stats.unsafeFiles++;
				stats.filesSkipped++;
				continue;
			}
			stats.filesScanned++;
			const relPosix = rel.split(sep).join("/");
			const result = await readSafeFileExcerpts(fh, relPosix, title, signal, approxBytes, stats);
			if (result.binary) {
				stats.binaryFiles++;
				stats.filesSkipped++;
				continue;
			}
			approxBytes += result.bytes;
			stats.linesOmitted += result.omitted;
			for (const item of result.items) excerpts.push(item);
			stats.included = excerpts.length;
		} catch (error) {
			if (error?.name === "AbortError" || error?.code === "EXCERPT_PAYLOAD_TOO_LARGE") throw error;
			stats.filesSkipped++;
		} finally {
			if (fh) await fh.close().catch(() => {});
		}
	}
	stats.filesSkipped += walkCtx.missed;
	return { excerpts, stats };
}
