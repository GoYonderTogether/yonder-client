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
	Download,
	History,
	Images,
	Laptop,
	ListChecks,
	MonitorSmartphone,
	RefreshCw,
	Settings2,
	Smartphone,
} from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router";
import { isTauri } from "../../lib/keychain.ts";
import { BotMotion } from "../bot-motion.tsx";
import { primaryConversation } from "../conversation-presentation.tsx";
import { SessionPending } from "../splash.tsx";
import { Authorize, BindPhone, CopyRequest, PairDevice, Panel } from "./access.tsx";
import { Heatmap, summarize } from "./coverage.tsx";
import { discoveryQuestions, prepareDiscovery } from "./discovery.ts";
import { sourceDevices } from "./source-devices.ts";
import "../../features/landing/views/landing.css";
import "../../features/landing/views/assets.css";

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
function Brand() {
	return (
		<Link to={isTauri() ? "/ai" : "/"} className="wordmark">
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
	const navigate = useNavigate();
	const api = useApi();
	const coverage = useQuery({
		queryKey: keys.memory.coverage(),
		queryFn: ({ signal }) => api.memoryCoverage(signal),
		retry: false,
		refetchOnMount: "always",
	});
	const devices = useDevices();
	const grants = useConnectors({ apple: true, android: true });
	const [panel, setPanel] = useState<"pair" | "bind" | "manage" | null>(null);
	const year = new Date().getFullYear();
	const stats = coverage.data && summarize(coverage.data);
	const populated = stats && (stats.total > 0 || stats.months.size > 0);
	const local = sourceDevices(devices.data?.items ?? [], grants.data?.items ?? [], stats);
	const hasGrants = local.some((d) => d.sources.length > 0);
	const photos =
		coverage.data?.photoMonths.length || stats?.kinds.has("photo") || local.some((d) => d.sources.includes("相册"));
	const questions = discoveryQuestions(stats, hasGrants, Boolean(photos), year);
	const due = coverage.isError || coverage.isPaused;
	const enabled = Boolean(primary && person && !skills.isLoading && !preparing);
	async function ask(phrase: string) {
		if (!primary || !person || preparing) return;
		setPreparing(true);
		try {
			const draft = await prepareDiscovery(
				person.id,
				primary.id,
				phrase,
				skills.data?.items ?? [],
				i18n.language !== "en",
			);
			if (draft) navigate("/ai");
		} catch {
			setDraftError(true);
		} finally {
			setPreparing(false);
		}
	}
	function refresh() {
		for (const q of [coverage, grants, devices, conversations, skills, me]) void q.refetch();
	}
	return (
		<>
			<header className="bar">
				<Brand />
				<div className="tools">
					{me.data && !me.data.signInMethods.some((m) => m.channel === "sms") && (
						<button type="button" onClick={() => setPanel("bind")}>
							绑定手机号
						</button>
					)}
					<button type="button" className="pill" onClick={() => setPanel("manage")}>
						<Settings2 size={15} /> 管理资料
					</button>
				</div>
			</header>
			<div className="asset-body">
				<h1>个人数字资产</h1>
				<section className="asset-paper">
					{pairedElsewhere && <p role="status">当前已登录，未切换账号。请在未登录的设备上配对。</p>}
					{due && (
						<p role="status">{stats ? "当前无法更新，显示上次同步的记录。" : "暂时无法读取资料，请检查网络后刷新。"}</p>
					)}
					{populated ? (
						<Heatmap stats={stats} year={year} />
					) : (
						!due && (
							<div className="asset-empty">
								<h2>{stats ? "从你愿意分享的资料开始" : "正在读取你的资料…"}</h2>
								{stats && (
									<p>
										{hasGrants
											? "已连接的资料尚未形成记录。你可以先请 Yonder 查一查。"
											: "只开相册，或只接入一台电脑，都可以。"}
									</p>
								)}
							</div>
						)
					)}
					{local.length > 0 && (
						<div className="asset-devices">
							{local.slice(0, 3).map((d) => {
								const Icon = ["ios", "android"].includes(d.platform) ? Smartphone : Laptop;
								return (
									<Link key={d.id} to="/me/connectors" className="asset-device">
										<Icon size={19} />
										<strong>{d.name}</strong>
										<span>{d.count > 0 ? `${d.count.toLocaleString()} 条` : `已授权 · ${d.sources.join("、")}`}</span>
									</Link>
								);
							})}
							{local.length > 3 && (
								<button type="button" onClick={() => setPanel("manage")}>
									另 {local.length - 3} 台
								</button>
							)}
						</div>
					)}
					<div className="asset-actions">
						<Link className="asset-bot" to="/ai" aria-label="打开主聊">
							<span>
								<BotMotion action={coverage.isFetching ? "search" : "idle"} />
							</span>
							打开主聊
						</Link>
						{questions.map(({ icon, label, phrase }) => {
							const Icon = { year: CalendarRange, detail: History, photo: Images, next: Bell }[icon];
							return (
								<button
									key={icon}
									type="button"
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
						{!questions.length && (
							<Link className="pill" to="/me/connectors">
								选择资料来源 <ArrowRight size={15} />
							</Link>
						)}
					</div>
					{questions.length > 0 && (draftError || !enabled) && (
						<p role="status">{draftError ? "无法保存草稿，请在主聊直接提问。" : "主聊暂不可用，请稍后刷新。"}</p>
					)}
					{devices.isError || grants.isError ? <p role="status">设备或授权状态暂时无法更新。</p> : null}
				</section>
				<div className="asset-links">
					<Link to="/memory/timeline">
						<History size={15} />
						时间线
					</Link>
					<Link to="/tasks">
						<ListChecks size={15} />
						事情
					</Link>
					<button type="button" onClick={() => setPanel("pair")}>
						<MonitorSmartphone size={15} />
						配对设备
					</button>
					<button type="button" disabled={coverage.isFetching} onClick={refresh}>
						<RefreshCw size={14} />
						刷新
					</button>
				</div>
			</div>
			{panel === "manage" && (
				<Panel close={() => setPanel(null)} title="管理资料">
					<div className="asset-manage">
						<Link className="inline-action" to="/me/connectors">
							<Settings2 size={16} />
							{hasGrants ? "管理资料授权" : "选择资料来源"}
							<ArrowRight size={15} />
						</Link>
						<p>在电脑或手机上登录同一账号，再由你选择是否开放系统相册或文件。</p>
						{local.map((d) => (
							<Link key={d.id} to="/me/connectors">
								<strong>{d.name}</strong>
								<p>
									{d.count > 0
										? `${d.count.toLocaleString()} 条${d.years.length ? ` · 覆盖 ${d.years.length} 年` : ""}　`
										: ""}
									{d.sources.length ? `已授权 · ${d.sources.join("、")}` : ""}
								</p>
							</Link>
						))}
						<p>使用云端模型或跨设备功能时，相关内容可能发送到云端。可随时在资料授权中关闭。</p>
						{!isTauri() && (
							<>
								<CopyRequest />
								<Link className="inline-action" to="/download">
									<Download size={16} />
									下载 Yonder
								</Link>
							</>
						)}
					</div>
				</Panel>
			)}
			{panel === "pair" && <PairDevice close={() => setPanel(null)} />}
			{panel === "bind" && <BindPhone close={() => setPanel(null)} />}
		</>
	);
}
