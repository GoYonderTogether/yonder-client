import { BrandedQrCode, Button, CodeField, PhoneField, TextInput } from "@yonder/ui-components";
import { ApiError, keys, useData, useDataQueryClient, useSessionStore } from "@yonder/ui-data";
import { Copy, X } from "lucide-react";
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

export const aiRequest = `请帮我在 Yonder「个人数字资产」页完成盘点（${PRODUCTION_API_ORIGIN}/my-assets）。先用 yonder-headless --help 确认本机支持 inventory。不可用就停下，告诉我可以留在本页与 Yonder 对话。可用时先问我愿意盘点哪些来源，等我确认后仅用 inventory --sources 统计选定范围，告诉我数量和缺口。若要同步，先说明会用分类月计数、盘点时间和来源状态替换账号上一次汇总。等我确认账号、服务地址和覆盖范围后，才可按原范围加 --sync 重新盘点并同步。成功后提醒我在本页刷新。不要切换应用、代我登录或授权，不要查看凭据、剪贴板或原文。`;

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
	return (
		<>
			<button
				className="inline-action"
				type="button"
				onClick={async () => {
					try {
						await navigator.clipboard.writeText(aiRequest);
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
					<textarea rows={6} aria-label="安装指令" readOnly value={aiRequest} onFocus={(e) => e.target.select()} />
				</Panel>
			)}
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
				e instanceof ApiError && e.code === "unauthenticated"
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
