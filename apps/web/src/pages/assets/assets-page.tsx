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
	ChevronRight,
	Download,
	History,
	Images,
	ListChecks,
	MonitorSmartphone,
	RefreshCw,
	Settings2,
} from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router";
import { isTauri } from "../../lib/keychain.ts";
import { BotMotion } from "../bot-motion.tsx";
import { primaryConversation } from "../conversation-presentation.tsx";
import { SessionPending } from "../splash.tsx";
import { Authorize, BindPhone, CopyRequest, PairDevice } from "./access.tsx";
import { Heatmap, summarize } from "./coverage.tsx";
import { discoveryQuestions, prepareDiscovery } from "./discovery.ts";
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
	const [panel, setPanel] = useState<"pair" | "bind" | null>(null);
	const year = new Date().getFullYear();
	const stats = coverage.data && summarize(coverage.data);
	const populated = stats && (stats.total > 0 || stats.months.size > 0);
	const local = devices.data?.items.filter((d) => d.platform !== "web") ?? [];
	const photos =
		coverage.data?.photoMonths.length ||
		stats?.kinds.has("photo") ||
		grants.data?.items.some((g) => g.connectorId === "apple-photos");
	const questions = discoveryQuestions(stats, Boolean(grants.data?.items.length), Boolean(photos), year);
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
					<Link className="pill" to="/ai">
						打开主聊 <ArrowRight size={14} />
					</Link>
				</div>
			</header>
			<div className="asset-body">
				<h1>个人数字资产</h1>
				{pairedElsewhere && <p role="status">当前已登录，未切换账号。请在未登录的设备上配对。</p>}
				<section className="asset-paper">
					<div className="asset-row">
						<Link className="asset-bot" to="/ai">
							<span>
								<BotMotion action={coverage.isFetching ? "search" : "idle"} />
							</span>
							{me.data?.bot.displayName || "Yonder"}
						</Link>
						<button className="inline-action" type="button" disabled={coverage.isFetching} onClick={refresh}>
							<RefreshCw size={14} />
							刷新
						</button>
					</div>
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
										{grants.data?.items.length
											? "已连接的资料尚未形成记录。你可以先请 Yonder 查一查。"
											: "只开相册，或只接入一台电脑，都可以。"}
									</p>
								)}
							</div>
						)
					)}
					{questions.length > 0 ? (
						<div className="asset-prompts">
							{questions.map(({ icon, label, phrase }) => {
								const Icon = { year: CalendarRange, detail: History, photo: Images, next: Bell }[icon];
								return (
									<button key={icon} type="button" disabled={!enabled} onClick={() => ask(phrase)}>
										<Icon size={19} />
										{label}
										<ChevronRight size={16} />
									</button>
								);
							})}
							<small>
								{draftError
									? "无法保存草稿，请在主聊直接提问。"
									: enabled
										? "在主聊里确认发送。已有草稿会保留。"
										: "主聊暂不可用，请稍后刷新。"}
							</small>
						</div>
					) : null}
					<div className="asset-links">
						<Link to="/me/connectors" className="pill">
							<Settings2 size={16} />
							{grants.data?.items.length ? "管理资料授权" : "选择资料来源"}
						</Link>
						<Link to="/memory/timeline">
							<History size={17} />
							时间线
						</Link>
						<Link to="/tasks">
							<ListChecks size={17} />
							事情
						</Link>
					</div>
				</section>
				<section className="asset-paper">
					<div className="asset-row">
						<h2>我的设备</h2>
						<button className="inline-action" type="button" onClick={() => setPanel("pair")}>
							<MonitorSmartphone size={17} />
							配对设备
						</button>
					</div>
					{devices.isError || grants.isError ? <p>设备或授权状态暂时无法更新。</p> : null}
					{local.map((device) => {
						const shared = grants.data?.items.filter((g) => g.deviceId === device.id) ?? [];
						const indexed = stats?.devices.get(device.id);
						return (
							<Link key={device.id} className="asset-device" to="/me/connectors">
								<div>
									<strong>{device.remark || device.name}</strong> · {device.status === "online" ? "在线" : "离线"}
									<p>
										{indexed
											? `${indexed.count.toLocaleString()} 条${indexed.years.size ? ` · 覆盖 ${indexed.years.size} 年` : ""}　`
											: ""}
										{shared.length
											? shared.map((s) => s.name + (s.status === "offline" ? "（离线）" : "")).join("、")
											: grants.isSuccess
												? "暂无已授权来源"
												: ""}
									</p>
								</div>
								<ChevronRight size={17} />
							</Link>
						);
					})}
					{!local.length && !devices.isError && <p>在电脑或手机上登录同一账号，再由你选择是否开放系统相册或文件。</p>}
					<p>使用云端模型或跨设备功能时，相关内容可能发送到云端。可随时在资料授权中关闭。</p>
					{!isTauri() && (
						<div className="asset-links">
							<CopyRequest />
							<Link to="/download">
								<Download size={16} />
								下载 Yonder
							</Link>
						</div>
					)}
				</section>
			</div>
			{panel === "pair" && <PairDevice close={() => setPanel(null)} />}
			{panel === "bind" && <BindPhone close={() => setPanel(null)} />}
		</>
	);
}
