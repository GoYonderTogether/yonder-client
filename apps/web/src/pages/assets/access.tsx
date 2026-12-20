import { useQuery } from "@tanstack/react-query";
import { BrandedQrCode, Button, CodeField, PhoneField, TextInput } from "@yonder/ui-components";
import { ApiError, keys, useApi, useData, useDataQueryClient, useSessionStore } from "@yonder/ui-data";
import { Copy, FileSearch, FileText, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useHref, useNavigate } from "react-router";
import {
	COUNTRY_CODES,
	DEFAULT_COUNTRY_CODE,
	describeFailure,
	isValidE164,
	type Translate,
	toE164,
} from "../../features/auth/index.ts";
import { BUILD_VERSION, PRODUCTION_API_ORIGIN } from "../../lib/config.ts";
import { useDeviceInfo } from "../../lib/device-info.ts";

const inventoryInstruction = (origin: string, withExcerpts = false) =>
	withExcerpts
		? `请先询问我要盘点哪个文档目录，等我给出绝对路径后，在交互式终端运行 \`yonder-headless inventory --sources documents --document-root <selected absolute path> --server ${origin} --pair --with-excerpts\`。会同步每月数量，以及所选目录的 Markdown 和 TXT 文件名与过滤后的原文行（可能包含全文）。终端提示配对码时停下来，由我本人私下粘贴确认；不要索要配对码，也不要把它放进命令、URL、存储或日志。`
		: `请先询问我要盘点哪个文档目录，等我给出绝对路径后，在交互式终端运行 \`yonder-headless inventory --sources documents --document-root <selected absolute path> --server ${origin} --pair\`。只同步每月数量，不读取或上传原文。终端提示配对码时停下来，由我本人私下粘贴确认；不要索要配对码，也不要把它放进命令、URL、存储或日志。`;

const publicAiRequest = (origin: string) =>
	`请帮我在 Yonder「个人数字资产」页（${origin}/my-assets）盘点文档。先运行 yonder-headless --help 确认支持 --pair；不可用就停下，告诉我可以留在本页与 Yonder 对话。可用时提醒我先在本页点「免登录体验」或登录已有账号，再打开「管理资料 → 连接电脑盘点文档」。${inventoryInstruction(origin)}不要打开其他应用、代我登录或授权，不要读取凭据、剪贴板或原文。`;

export const aiRequest = publicAiRequest(PRODUCTION_API_ORIGIN);

export function pairCode(input: string, origin: string) {
	const raw = input.trim();
	if (/^[\w-]{43}$/.test(raw)) return raw;
	try {
		const url = new URL(raw);
		if (
			url.origin !== origin ||
			url.username ||
			url.password ||
			url.search ||
			!/^\/(?:beta\/)?my-assets$/.test(url.pathname)
		)
			return;
		return /^#pair=([\w-]{43})$/.exec(url.hash)?.[1];
	} catch {
		return;
	}
}

export function Panel({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
	const ref = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		ref.current?.showModal();
	}, []);
	return (
		<dialog ref={ref} onClose={close} aria-label={title}>
			<div className="modal asset-panel">
				<button className="close" type="button" onClick={close} aria-label="关闭">
					<X size={17} />
				</button>
				<h3>{title}</h3>
				{children}
			</div>
		</dialog>
	);
}

export function CopyRequest() {
	const [state, setState] = useState<"idle" | "done" | "manual">("idle");
	const request = publicAiRequest(typeof window === "undefined" ? PRODUCTION_API_ORIGIN : window.location.origin);
	return (
		<>
			<button
				className="inline-action"
				type="button"
				onClick={async () => {
					try {
						await navigator.clipboard.writeText(request);
						setState("done");
					} catch {
						setState("manual");
					}
				}}
			>
				<Copy size={16} />
				{state === "done" ? "已复制，粘贴给本机 AI" : "复制给我的 AI"}
			</button>
			{state === "manual" && (
				<Panel close={() => setState("idle")} title="把指令复制给本机 AI">
					<textarea rows={6} aria-label="安装指令" readOnly value={request} onFocus={(e) => e.target.select()} />
				</Panel>
			)}
		</>
	);
}

const pairKey = (accountId: string) => `yonder.inventory-pair.${accountId}`;
const readPairId = (accountId: string) => {
	try {
		return window.sessionStorage.getItem(pairKey(accountId)) ?? "";
	} catch {
		return "";
	}
};
const writePairId = (accountId: string, pairId: string) => {
	try {
		if (pairId) window.sessionStorage.setItem(pairKey(accountId), pairId);
		else window.sessionStorage.removeItem(pairKey(accountId));
	} catch {}
};

export function InventoryPair({ accountId, onSynced }: { accountId: string; onSynced: () => void }) {
	const api = useApi();
	const [pairId, setPairId] = useState(() => readPairId(accountId));
	const [ticket, setTicket] = useState<{ code: string; expiresAt: string }>();
	const [mode, setMode] = useState<"counts" | "excerpts" | null>(null);
	const [busy, setBusy] = useState<"" | "create" | "create-excerpts" | "revoke">("");
	const [manual, setManual] = useState<"instruction" | "code" | null>(null);
	const [message, setMessage] = useState("");
	const [timedOut, setTimedOut] = useState(false);
	const [pollStartedAt, setPollStartedAt] = useState(() => Date.now());
	const alive = useRef(true);
	const syncedId = useRef("");
	const onSyncedRef = useRef(onSynced);
	onSyncedRef.current = onSynced;

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	useEffect(() => {
		if (!pairId) return;
		const remaining = Math.max(0, pollStartedAt + 5 * 60_000 - Date.now());
		setTimedOut(remaining === 0);
		if (remaining === 0) return;
		const timer = setTimeout(() => setTimedOut(true), remaining);
		return () => clearTimeout(timer);
	}, [pairId, pollStartedAt]);

	useEffect(() => {
		if (!ticket) return;
		const ms = Date.parse(ticket.expiresAt) - Date.now();
		if (!Number.isFinite(ms)) return;
		const timer = setTimeout(
			() => {
				setTicket(undefined);
				setManual(null);
			},
			Math.max(0, ms),
		);
		return () => clearTimeout(timer);
	}, [ticket]);

	const status = useQuery({
		queryKey: ["memory", "inventory-pair", accountId, pairId],
		enabled: Boolean(pairId) && busy !== "revoke" && !timedOut,
		retry: false,
		queryFn: ({ signal }) => api.inventoryPairStatus(pairId, signal),
		refetchInterval: (query) => {
			if (timedOut) return false;
			const s = query.state.data?.state;
			if (s === "synced" || s === "expired") return false;
			const err = query.state.error;
			if (err instanceof ApiError && [401, 403, 404, 410].includes(err.status)) return false;
			if (query.state.fetchFailureCount >= 5) return false;
			return 2_000;
		},
	});

	const state = status.data?.state;
	const errStatus = status.error instanceof ApiError ? status.error.status : 0;
	const authError = errStatus === 401 || errStatus === 403;
	const paused =
		Boolean(pairId) && state !== "synced" && state !== "expired" && (timedOut || authError || status.failureCount >= 5);

	useEffect(() => {
		if (!pairId) return;
		if (state === "expired" || errStatus === 404 || errStatus === 410) {
			writePairId(accountId, "");
			setPairId("");
			setTicket(undefined);
			setMode(null);
			setManual(null);
			setMessage("配对已过期，请重新连接。");
			return;
		}
		if (state === "connected" || state === "synced") {
			setTicket(undefined);
			setManual(null);
			setMessage((m) => (m === "撤销失败，请重试。" ? m : ""));
		}
		if (state === "synced" && syncedId.current !== pairId) {
			syncedId.current = pairId;
			onSyncedRef.current();
		}
	}, [accountId, errStatus, pairId, state]);

	async function start(excerpts = false) {
		if (busy || pairId) return;
		setBusy(excerpts ? "create-excerpts" : "create");
		setMessage("");
		setManual(null);
		setTimedOut(false);
		try {
			const created = excerpts ? await api.createInventoryPair(true) : await api.createInventoryPair();
			writePairId(accountId, created.pairId);
			if (!alive.current) return;
			syncedId.current = "";
			setPollStartedAt(Date.now());
			setPairId(created.pairId);
			setMode(excerpts ? "excerpts" : "counts");
			setTicket({ code: created.code, expiresAt: created.expiresAt });
		} catch {
			if (alive.current) setMessage("暂时无法生成配对码，请稍后重试。");
		} finally {
			if (alive.current) setBusy("");
		}
	}

	async function revoke() {
		if (busy || !pairId) return;
		setBusy("revoke");
		setMessage("");
		try {
			await api.revokeInventoryPair(pairId).catch((error: unknown) => {
				const code = error instanceof ApiError ? error.status : 0;
				if (code !== 404 && code !== 410) throw error;
			});
			writePairId(accountId, "");
			if (!alive.current) return;
			syncedId.current = "";
			setPairId("");
			setTicket(undefined);
			setMode(null);
			setManual(null);
			setMessage("已撤销文档盘点配对。");
		} catch {
			if (alive.current) setMessage("撤销失败，请重试。");
		} finally {
			if (alive.current) setBusy("");
		}
	}

	async function copy(kind: "instruction" | "code") {
		if (!ticket || (kind === "instruction" && !mode)) return;
		const text = kind === "code" ? ticket.code : inventoryInstruction(window.location.origin, mode === "excerpts");
		try {
			await navigator.clipboard.writeText(text);
			if (!alive.current) return;
			setManual(null);
			setMessage(kind === "code" ? "临时配对码已复制，请仅在终端粘贴。" : "已复制 AI 指令。");
		} catch {
			if (!alive.current) return;
			setManual(kind);
			setMessage(kind === "code" ? "请手动复制临时配对码。" : "请手动复制 AI 指令。");
		}
	}

	const excerptCount = status.data?.excerptCount;
	const syncedText =
		typeof excerptCount === "number"
			? excerptCount > 0
				? `已同步每月文档数量；已同步 ${excerptCount.toLocaleString()} 行过滤后的原文。`
				: "已同步每月文档数量；未同步原文行。"
			: mode === "counts"
				? "已同步每月文档数量，不传原文。"
				: "已同步每月文档数量；未返回原文行数。";
	const stateText =
		state === "synced"
			? syncedText
			: paused
				? authError
					? "暂时无法检查配对状态。"
					: state === "connected"
						? "电脑已连接，等待同步超时。可重试检查或撤销配对。"
						: "状态检查已暂停，可重试或撤销。"
				: state === "connected"
					? mode === "excerpts"
						? "电脑已连接，正在统计每月数量并同步过滤后的原文行…"
						: mode === "counts"
							? "电脑已连接，正在统计每月数量，不传原文…"
							: "电脑已连接，正在等待同步结果…"
					: status.isError
						? "状态检查失败，正在重试…"
						: state === "pending"
							? ticket && mode
								? mode === "excerpts"
									? "先把指令发给 AI。配对码只粘贴到电脑终端，两分钟内有效。将同步每月数量及所选目录 Markdown/TXT 的文件名与过滤后的原文行。"
									: "先把指令发给 AI。配对码只粘贴到电脑终端，两分钟内有效。只同步每月数量，不传原文。"
								: "等待终端连接。如未保存配对码，请撤销后重新连接。"
							: pairId
								? "正在检查配对状态…"
								: "";
	const statusText =
		(state === "connected" || state === "synced") && message !== "撤销失败，请重试。"
			? stateText
			: message || stateText;

	if (!pairId) {
		return (
			<>
				<button className="inline-action" type="button" disabled={Boolean(busy)} onClick={() => void start(false)}>
					<FileText size={16} />
					{busy === "create" ? "正在生成…" : "连接电脑盘点文档"}
				</button>
				<button className="inline-action" type="button" disabled={Boolean(busy)} onClick={() => void start(true)}>
					<FileSearch size={16} />
					{busy === "create-excerpts" ? "正在生成…" : "连接并检索原文"}
				</button>
				<small>
					所选目录的 Markdown 和 TXT
					文件名及过滤后的原文行会同步至私人云端，可能包含全文。撤销后停止同步并移除索引，已发送的消息保留。
				</small>
				{message && <small role="status">{message}</small>}
			</>
		);
	}
	return (
		<>
			{state !== "connected" && state !== "synced" && ticket && mode && (
				<button
					className="inline-action"
					type="button"
					disabled={Boolean(busy)}
					onClick={() => void copy("instruction")}
				>
					<Copy size={16} />
					复制 AI 指令
				</button>
			)}
			{state !== "connected" && state !== "synced" && ticket && (
				<button className="inline-action" type="button" disabled={Boolean(busy)} onClick={() => void copy("code")}>
					<Copy size={16} />
					复制临时配对码
				</button>
			)}
			{manual === "instruction" && ticket && mode && (
				<textarea
					rows={4}
					aria-label={mode === "excerpts" ? "原文检索盘点指令" : "公开盘点指令"}
					readOnly
					value={inventoryInstruction(window.location.origin, mode === "excerpts")}
					onFocus={(e) => e.target.select()}
				/>
			)}
			{manual === "code" && ticket && (
				<TextInput aria-label="临时配对码" readOnly value={ticket.code} onFocus={(e) => e.target.select()} />
			)}
			{paused && (
				<button
					className="inline-action"
					type="button"
					disabled={Boolean(busy)}
					onClick={() => {
						setMessage("");
						setTimedOut(false);
						setPollStartedAt(Date.now());
						void status.refetch();
					}}
				>
					重试检查
				</button>
			)}
			<button className="inline-action" type="button" disabled={Boolean(busy)} onClick={() => void revoke()}>
				{busy === "revoke" ? "撤销中…" : "撤销配对"}
			</button>
			<small role="status">{statusText}</small>
		</>
	);
}

function pairingOrigin(baseUrl: string) {
	return baseUrl ? new URL(baseUrl).origin : window.location.origin;
}
export function Authorize({ pair, initial, close }: { pair: boolean; initial: string; close: () => void }) {
	const { api, client, storage, startSession, realtime } = useData();
	const device = useDeviceInfo(storage, BUILD_VERSION);
	const [input, setInput] = useState(initial);
	useEffect(() => {
		if (initial) setInput(initial);
	}, [initial]);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState("");
	const navigate = useNavigate();
	async function enter() {
		if (pending || useSessionStore.getState().status !== "signed-out") return;
		const code = pairCode(input, pairingOrigin(client.baseUrl));
		if (pair && !code) {
			setError("请粘贴此服务生成的完整配对链接。");
			return;
		}
		setPending(true);
		try {
			const session =
				pair && code
					? await api.redeemPairing({ code, device, agreeTerms: true })
					: await api.trial({ agreeTerms: true, device });
			if (useSessionStore.getState().status !== "signed-out") return;
			close();
			await startSession(session);
			realtime.connect();
			navigate("/my-assets", { replace: true });
		} catch (e) {
			setError(
				e instanceof ApiError && e.status === 429
					? pair
						? "配对尝试过于频繁，请稍后再试。"
						: "免登录体验次数已用完，请登录已有账号或稍后再试。"
					: e instanceof ApiError && e.code === "unauthenticated"
						? "配对链接已失效，请在原设备重新生成。"
						: e instanceof ApiError && e.code === "forbidden"
							? "当前服务尚未开放体验，请先登录。"
							: "连接失败，请检查网络后重试。",
			);
			setPending(false);
		}
	}
	return (
		<Panel close={close} title={pair ? "连接已有账号" : "开始个人体验"}>
			{pair ? (
				<>
					<p>仅使用你自己刚生成的链接。确认后，这台设备就能访问该账号。</p>
					<TextInput
						type="password"
						autoComplete="off"
						placeholder="粘贴配对链接或配对码"
						aria-label="配对链接或配对码"
						value={input}
						onChange={(e) => {
							setInput(e.target.value);
							setError("");
						}}
					/>
				</>
			) : (
				<p>无需手机号。稍后可绑定手机找回账号。若已有 Yonder，请直接登录，避免创建另一个账号。</p>
			)}
			<div>
				继续即同意 <Link to="/terms">用户协议</Link> 和 <Link to="/privacy">隐私政策</Link>。资料另行授权。
			</div>
			{error && <span role="alert">{error}</span>}
			<Button loading={pending} disabled={pending || (pair && !input.trim())} onClick={() => void enter()}>
				{pair ? "确认配对" : "同意并体验"}
			</Button>
			<Link to="/sign-in?next=/my-assets">登录已有账号</Link>
		</Panel>
	);
}

export function PairDevice({ close }: { close: () => void }) {
	const { client, api } = useData();
	const path = useHref("/my-assets");
	const [ticket, setTicket] = useState<{ code: string; expiresAt: string }>();
	const [pending, setPending] = useState(false);
	const [message, setMessage] = useState("");
	const [manual, setManual] = useState(false);
	useEffect(() => {
		if (!ticket) return;
		const timer = setTimeout(
			() => {
				setTicket(undefined);
				setMessage("链接已过期。");
				setManual(false);
			},
			Math.max(0, Date.parse(ticket.expiresAt) - Date.now()),
		);
		return () => clearTimeout(timer);
	}, [ticket]);
	const url = ticket ? `${pairingOrigin(client.baseUrl)}${path}#pair=${ticket.code}` : "";
	return (
		<Panel close={close} title="配对另一台设备">
			<p>用另一台设备扫码在浏览器打开，或在 Yonder 登录页选择「用配对链接登录」。</p>
			<strong>仅供本人登录，切勿发给 AI 或他人。</strong>
			{url ? (
				<>
					<BrandedQrCode label="本人设备配对" value={url} size={172} />
					<Button
						onClick={async () => {
							try {
								await navigator.clipboard.writeText(url);
								setMessage("链接已复制，仅可用一次。");
							} catch {
								setManual(true);
							}
						}}
					>
						复制配对链接
					</Button>
					{manual && <TextInput aria-label="一次性链接" readOnly value={url} onFocus={(e) => e.target.select()} />}
				</>
			) : (
				<Button
					loading={pending}
					disabled={pending}
					onClick={async () => {
						setPending(true);
						setMessage("");
						try {
							setTicket(await api.createPairing());
						} catch {
							setMessage("暂时无法生成配对链接，请稍后重试。");
						} finally {
							setPending(false);
						}
					}}
				>
					生成一次性链接
				</Button>
			)}
			<small role="status">{message || "两分钟内有效，每台设备需要单独配对。"}</small>
		</Panel>
	);
}

export function BindPhone({ close }: { close: () => void }) {
	const { api } = useData();
	const cache = useDataQueryClient();
	const { t } = useTranslation();
	const [country, setCountry] = useState(DEFAULT_COUNTRY_CODE);
	const [number, setNumber] = useState("");
	const [code, setCode] = useState("");
	const [sent, setSent] = useState(false);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState("");
	const target = toE164(country, number);
	async function submit() {
		if (pending) return;
		setPending(true);
		setError("");
		try {
			if (!sent) {
				await api.sendCode({ channel: "sms", target, purpose: "sign_up" });
				setSent(true);
			} else {
				const updated = await api.bindPhone({ target, code });
				if (cache.getQueryData<{ member: { id: string } }>(keys.me())?.member.id === updated.member.id)
					cache.setQueryData(keys.me(), updated);
				close();
			}
		} catch (e) {
			setError(
				e instanceof ApiError && e.code === "phone_taken"
					? "该手机号已关联其他账号，无法合并。"
					: describeFailure(e, t as unknown as Translate).text,
			);
		} finally {
			setPending(false);
		}
	}
	return (
		<Panel close={close} title="绑定手机号">
			<p>下次用手机号登录，保留当前账号和全部记录。</p>
			<PhoneField
				id="asset-phone"
				type="tel"
				inputMode="tel"
				aria-label="手机号"
				autoComplete="tel-national"
				value={number}
				onChange={(e) => setNumber(e.target.value)}
				countryCode={country}
				countries={COUNTRY_CODES}
				onCountryCodeChange={setCountry}
				countryLabel="国家和地区"
				disabled={sent || pending}
			/>
			{sent && (
				<>
					<CodeField id="asset-otp" label="短信验证码" value={code} onChange={setCode} disabled={pending} />
					<button
						type="button"
						disabled={pending}
						onClick={() => {
							setCode("");
							setSent(false);
							setError("");
						}}
					>
						更换号码或重新获取验证码
					</button>
				</>
			)}
			{error && <span role="alert">{error}</span>}
			<Button
				disabled={pending || !isValidE164(target) || (sent && code.length !== 6)}
				loading={pending}
				onClick={() => void submit()}
			>
				{sent ? "确认绑定" : "发送验证码"}
			</Button>
		</Panel>
	);
}
