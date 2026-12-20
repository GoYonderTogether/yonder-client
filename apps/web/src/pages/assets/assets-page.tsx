import { useQuery } from "@tanstack/react-query";
import {
	keys,
	useApi,
	useConnectors,
	useConversations,
	useDevices,
	useMe,
	useSessionStore,
	useSkills,
} from "@yonder/ui-data";
import {
	ArrowRight,
	Bell,
	CalendarRange,
	ChevronDown,
	ChevronRight,
	Download,
	FolderPlus,
	History,
	Images,
	Info,
	Laptop,
	MonitorSmartphone,
	Phone,
	RefreshCw,
	Settings2,
	Smartphone,
} from "lucide-react";
import { lazy, Suspense, useEffect, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router";
import { isTauri } from "../../lib/keychain.ts";
import { BotMotion } from "../bot-motion.tsx";
import { primaryConversation } from "../conversation-presentation.tsx";
import { SessionPending } from "../splash.tsx";
import { Authorize, BindPhone, CopyRequest, InventoryPair, PairDevice, Panel } from "./access.tsx";
import { Heatmap, renderSourceCount, summarize } from "./coverage.tsx";
import { discoveryQuestions, prepareDiscovery } from "./discovery.ts";
import { sourceDevices } from "./source-devices.ts";
import "../../features/landing/views/landing.css";
import "../../features/landing/views/assets.css";

const AssetChat = lazy(() => import("./asset-chat.tsx").then(({ AssetChat }) => ({ default: AssetChat })));

export function AssetsPage() {
	const { hash, search } = useLocation();
	const [incoming, setIncoming] = useState("");
	const [alreadySignedIn, setAlreadySignedIn] = useState(false);
	const navigate = useNavigate();
	const booting = useSessionStore((s) => s.booting);
	const status = useSessionStore((s) => s.status);
	useLayoutEffect(() => {
		if (hash.startsWith("#pair=")) {
			setIncoming(hash.slice(6));
			navigate("/my-assets", { replace: true });
		}
	}, [hash, navigate]);
	useEffect(() => {
		if (booting || status === "unknown" || !incoming) return;
		if (status === "signed-in") {
			setAlreadySignedIn(true);
			setIncoming("");
		}
	}, [booting, status, incoming]);
	useEffect(() => {
		const previous = document.title;
		document.title = "个人数字资产 · Yonder";
		return () => {
			document.title = previous;
		};
	}, []);
	if (booting || status === "unknown") return <SessionPending booting={booting} />;
	return (
		<main className="landing asset-shell">
			<div className="hero">
				<div className="coast" aria-hidden>
					<div className="sun" />
				</div>
				{status === "signed-in" ? (
					<Archive pairedElsewhere={alreadySignedIn} />
				) : (
					<Welcome incoming={incoming} consume={() => setIncoming("")} pair={new URLSearchParams(search).has("pair")} />
				)}
			</div>
		</main>
	);
}
function Brand({ reset }: { reset?: () => void }) {
	if (reset)
		return (
			<button type="button" className="wordmark" onClick={reset} aria-label="Yonder · 返回总览">
				<img src="/favicon.svg" alt="" />
				Yonder
			</button>
		);
	return (
		<Link to={isTauri() ? "/my-assets" : "/"} className="wordmark">
			<img src="/favicon.svg" alt="" />
			Yonder
		</Link>
	);
}
function Welcome({ incoming, pair, consume }: { incoming: string; pair: boolean; consume: () => void }) {
	const [action, setAction] = useState<"trial" | "pair" | null>(pair ? "pair" : null);
	return (
		<>
			<header className="bar">
				<Brand />
				<div className="tools">
					<button type="button" onClick={() => setAction("pair")}>
						配对设备
					</button>
					<Link className="pill" to="/sign-in?next=/my-assets">
						登录
					</Link>
				</div>
			</header>
			<section className="intro">
				<h1>
					过去十年，
					<br />
					你留下了多少东西？
				</h1>
				<p>
					从一张照片、一段对话开始。
					<br />和 Yonder 一起，找回你经历过的变化。
				</p>
				<div className="hero-actions">
					<button className="pill" type="button" onClick={() => setAction("trial")}>
						免登录体验 <ArrowRight size={16} />
					</button>
					<CopyRequest />
				</div>
				{!isTauri() && (
					<Link className="asset-download" to="/download">
						<Download size={15} /> 没有 AI 助手？下载 Yonder
					</Link>
				)}
			</section>
			{(incoming || action) && (
				<Authorize
					pair={Boolean(incoming) || action === "pair"}
					initial={incoming}
					close={() => {
						consume();
						setAction(null);
					}}
				/>
			)}
		</>
	);
}

function Archive({ pairedElsewhere }: { pairedElsewhere: boolean }) {
	const me = useMe();
	const { i18n } = useTranslation();
	const person = me.data?.member;
	const conversations = useConversations();
	const skills = useSkills();
	const [draftError, setDraftError] = useState(false);
	const [preparing, setPreparing] = useState(false);
	const primary = primaryConversation(conversations.data?.items, me.data?.bot.id);
	const api = useApi();
	const coverage = useQuery({
		queryKey: keys.memory.coverage(),
		queryFn: ({ signal }) => api.memoryCoverage(signal),
		retry: false,
		refetchOnMount: "always",
	});
	const devices = useDevices();
	const grants = useConnectors({ apple: true, android: true });

	const [panel, setPanel] = useState<"chat" | "scope" | "devices" | "pair" | "bind" | "manage" | null>(null);
	const [deviceId, setDeviceId] = useState("");
	const [saved, setSaved] = useState(false);
	const [resetKey, setResetKey] = useState(0);
	const year = new Date().getFullYear();
	const data = coverage.data;
	const readOnly = !data || data.readOnly === true;
	const stored = data && summarize(data);
	const inventory = data?.inventory;
	const scanned = inventory && summarize(inventory);
	const viewingScan = Boolean(!saved && scanned);
	const stats = viewingScan ? scanned : stored;
	const populated = stats && (stats.total > 0 || stats.months.size > 0);
	const local = sourceDevices(devices.data?.items ?? [], grants.data?.items ?? [], stored);
	const selected = local.find((d) => d.id === deviceId) ?? local[0];
	const byDevice =
		selected &&
		data &&
		summarize({
			months: data.months.filter((row) => row.deviceId === selected.id),
			undated: data.undated.filter((row) => row.deviceId === selected.id),
			photoMonths: [],
			calendarMonths: [],
		});
	const hasGrants = local.some((d) => d.sources.length > 0);
	const photos = Boolean(
		data?.photoMonths.length || stored?.kinds.has("photo") || local.some((d) => d.sources.includes("相册")),
	);
	const questions = readOnly ? [] : discoveryQuestions(stored, hasGrants, photos, year);
	const due = coverage.isError || coverage.isPaused;
	const enabled = Boolean(primary && person && !skills.isLoading && !preparing && !readOnly);
	const close = () => setPanel(null);
	function reset() {
		close();
		setSaved(false);
		setResetKey((k) => k + 1);
		setDraftError(false);
		if (window.scrollY) window.scrollTo(0, 0);
	}
	function showDevice(id: string) {
		setDeviceId(id);
		setPanel("devices");
	}
	async function ask(phrase: string, discovery = true) {
		if (!primary || !person || !enabled) return;
		setPreparing(true);
		setDraftError(false);
		try {
			const draft = await prepareDiscovery(
				person.id,
				primary.id,
				phrase,
				discovery ? (skills.data?.items ?? []) : [],
				i18n.language !== "en",
			);
			if (draft) setPanel("chat");
		} catch {
			setDraftError(true);
			close();
		} finally {
			setPreparing(false);
		}
	}
	function authorize() {
		void ask("我想接入个人资料。请先让我选设备和资料类型，再发起系统授权，等我确认。", false);
	}
	function refresh() {
		for (const q of [coverage, grants, devices, conversations, skills, me]) void q.refetch();
	}
	return (
		<>
			<header className="bar" inert={panel === "chat"}>
				<Brand reset={reset} />
				<div className="tools">
					<button type="button" className="asset-refresh" disabled={coverage.isFetching} onClick={refresh}>
						<RefreshCw size={14} />
						{coverage.isFetching ? "更新中" : "刷新"}
					</button>
					{!readOnly && (
						<button type="button" className="pill" onClick={() => setPanel("manage")}>
							<Settings2 size={15} />
							管理资料
						</button>
					)}
				</div>
			</header>
			<div className="asset-body" inert={panel === "chat"}>
				<h1>个人数字资产</h1>
				<section className="asset-paper">
					{pairedElsewhere && <p role="status">当前已登录，未切换账号。请在未登录的设备上配对。</p>}
					{due && (
						<p role="status">{stats ? "当前无法更新，显示上次同步的记录。" : "暂时无法读取资料，请检查网络后刷新。"}</p>
					)}
					{scanned && stored && (
						<div className="asset-modes">
							<div>
								<button type="button" aria-pressed={viewingScan} onClick={() => setSaved(false)}>
									设备盘点 <b>{scanned.total.toLocaleString()}</b>
								</button>
								<button type="button" aria-pressed={!viewingScan} onClick={() => setSaved(true)}>
									Yonder 已收录 <b>{stored.total.toLocaleString()}</b>
								</button>
							</div>
							<button type="button" className="asset-scope" aria-label="查看盘点范围" onClick={() => setPanel("scope")}>
								<Info size={16} />
								<span>盘点范围</span>
							</button>
						</div>
					)}
					{populated ? (
						<Heatmap key={`${resetKey}-${viewingScan}`} stats={stats} year={year} inventory={viewingScan} />
					) : (
						!due && (
							<div className="asset-empty">
								<h2>
									{!stats
										? "正在读取你的资料…"
										: viewingScan
											? "暂无设备盘点记录"
											: readOnly || hasGrants
												? "暂无已收录的资料"
												: "从你愿意分享的资料开始"}
								</h2>
							</div>
						)
					)}
					{local.length > 0 && (
						<div className="asset-devices">
							{local.slice(0, 3).map((d) => {
								const Icon = ["ios", "android"].includes(d.platform) ? Smartphone : Laptop;
								return (
									<button key={d.id} type="button" onClick={() => showDevice(d.id)} className="asset-device">
										<Icon size={18} />
										<strong>{d.name}</strong>
										<span>
											{d.count > 0 ? `已收录 ${d.count.toLocaleString()} 条` : `已授权 · ${d.sources.join("、")}`}
										</span>
										<ChevronRight size={14} />
									</button>
								);
							})}
							{local[3] && (
								<button type="button" onClick={() => showDevice(local[3]?.id ?? "")}>
									另 {local.length - 3} 台
								</button>
							)}
						</div>
					)}
					<div className="asset-actions">
						{primary && (
							<button type="button" className="asset-bot" onClick={() => setPanel("chat")}>
								<span>
									<BotMotion action={coverage.isFetching ? "search" : "idle"} />
								</span>
								{readOnly ? "查看主聊" : "打开主聊"}
							</button>
						)}
						{questions.map(({ icon, label, phrase }) => {
							const Icon = { year: CalendarRange, detail: History, photo: Images, next: Bell }[icon];
							return (
								<button
									key={icon}
									type="button"
									className="asset-question"
									aria-label={label}
									title={label}
									disabled={!enabled}
									onClick={() => ask(phrase)}
								>
									<Icon size={17} />
									<span>{label}</span>
									<span>{{ year: `${year} 回顾`, detail: "重看记录", photo: "翻翻相册", next: "明日跟进" }[icon]}</span>
								</button>
							);
						})}
						{!readOnly && !questions.length && (
							<button className="pill" type="button" disabled={!enabled} onClick={authorize}>
								接入资料 <ArrowRight size={15} />
							</button>
						)}
					</div>
					{draftError && <p role="alert">无法保存草稿，请在主聊直接提问。</p>}
					{!primary && !conversations.isFetching && <p role="status">主聊暂不可用，请稍后刷新。</p>}
					{devices.isError || grants.isError ? <p role="status">设备或授权状态暂时无法更新。</p> : null}
				</section>
			</div>
			{panel === "chat" && primary && (
				<Suspense
					fallback={
						<Panel title="正在打开主聊…" close={close}>
							{null}
						</Panel>
					}
				>
					<AssetChat conversationId={primary.id} close={close} readOnly={readOnly} />
				</Suspense>
			)}
			{panel === "scope" && inventory && (
				<Panel title="盘点范围" close={close}>
					<div className="asset-manage">
						<p>
							最近一次授权设备盘点 ·{" "}
							{new Date(inventory.scannedAt).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" })}
						</p>
						{inventory.partial.length > 0 && <p>{inventory.partial.join("、")}仅盘点了部分记录</p>}
						{inventory.unavailable.length > 0 && <p>{inventory.unavailable.join("、")}未能读取</p>}
						<p>设备盘点只同步数量，可能与 Yonder 已收录的资料重叠。</p>
						<button
							className="inline-action"
							type="button"
							onClick={() => {
								setSaved(viewingScan);
								close();
							}}
						>
							{viewingScan ? "查看 Yonder 已收录的资料" : "查看设备盘点"}
							<ArrowRight size={15} />
						</button>
					</div>
				</Panel>
			)}
			{panel === "devices" && selected && byDevice && (
				<Panel title="设备资料" close={close}>
					<div className="asset-manage">
						{local.length > 1 ? (
							<div className="asset-picker">
								<select aria-label="切换设备" value={selected.id} onChange={(e) => setDeviceId(e.target.value)}>
									{local.map((d) => (
										<option value={d.id} key={d.id}>
											{d.name}
										</option>
									))}
								</select>
								<ChevronDown size={16} />
							</div>
						) : (
							<strong>{selected.name}</strong>
						)}
						{byDevice.total > 0 && (
							<div className="asset-breakdown">
								<strong>已收录 {byDevice.total.toLocaleString()} 条</strong>
								{[...byDevice.kinds].map(([kind, count]) => (
									<div key={kind}>{renderSourceCount(kind, count)}</div>
								))}
							</div>
						)}
						{selected.sources.length > 0 && (
							<div className="asset-breakdown">
								<strong>已授权</strong>
								<p>{selected.sources.join("、")}</p>
							</div>
						)}
						{!readOnly && (
							<button className="inline-action" type="button" onClick={() => setPanel("manage")}>
								管理资料 <ArrowRight size={15} />
							</button>
						)}
					</div>
				</Panel>
			)}
			{!readOnly && panel === "manage" && (
				<Panel title="管理资料" close={close}>
					<div className="asset-manage">
						<button className="inline-action" type="button" disabled={!enabled} onClick={authorize}>
							<FolderPlus size={16} />请 Yonder 帮我接入资料
						</button>
						{selected && (
							<button className="inline-action" type="button" onClick={() => showDevice(selected.id)}>
								<Laptop size={16} />
								查看设备与授权
							</button>
						)}
						<button className="inline-action" type="button" onClick={() => setPanel("pair")}>
							<MonitorSmartphone size={16} />
							配对设备
						</button>
						{me.data && !me.data.signInMethods.some((m) => m.channel === "sms") && (
							<button className="inline-action" type="button" onClick={() => setPanel("bind")}>
								<Phone size={16} />
								绑定手机号
							</button>
						)}
						{!isTauri() && person && (
							<InventoryPair key={person.id} accountId={person.id} onSynced={() => void coverage.refetch()} />
						)}
						<p>开启云端模型或跨设备访问后，相关资料可能传到云端。</p>
					</div>
				</Panel>
			)}
			{!readOnly && panel === "pair" && <PairDevice close={close} />}
			{!readOnly && panel === "bind" && <BindPhone close={close} />}
		</>
	);
}
