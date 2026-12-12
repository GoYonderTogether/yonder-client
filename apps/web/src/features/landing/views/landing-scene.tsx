import { MobileDock, Rail, type TabId, workspaceCardSurface } from "@yonder/ui-shell";
import { type SyntheticEvent, useEffect, useRef, useState } from "react";
import { landingPhotos } from "./landing-photos.ts";
import meAvatar from "./media/avatars/me.jpg";
import "../../../pages/memory/timeline/timeline-cards.css";
import "../../../pages/memory/timeline/timeline-part-icons.css";
import { BrandIcon, Switch } from "@yonder/ui-components";
import {
	ArrowRight,
	BatteryFull,
	CalendarDays,
	Check,
	ChevronLeft,
	ChevronRight,
	ListChecks,
	Pause,
	Play,
	Plus,
	RotateCcw,
	Signal,
	Wifi,
	X,
} from "lucide-react";
import { Panel } from "./landing-panels.tsx";
import type { Copy, Demo, Detail } from "./landing-sources.tsx";

const navLabels = (t: Copy) => ({
	ai: "AI",
	memory: t("记忆", "Memory"),
	ideas: t("灵感", "Ideas"),
	tasks: t("任务", "Tasks"),
});
export function Scene(props: Demo & { meOpen: boolean }) {
	const { t, open } = props;
	const [desktop, setDesktop] = useState<TabId>("memory");
	const [phoneTab, setPhone] = useState<TabId>(() => (window.innerWidth < 780 ? "memory" : "ai"));
	const [tasks, setTasks] = useState(false);
	const phone = tasks ? "tasks" : phoneTab;
	useEffect(() => {
		const width = matchMedia("(max-width:779px)");
		const reset = () => setPhone(width.matches ? "memory" : "ai");
		width.addEventListener("change", reset);
		return () => width.removeEventListener("change", reset);
	}, []);
	const labels = navLabels(t);
	const ariaLabel = t("演示导航", "Demo navigation");
	function explore(e: SyntheticEvent) {
		if (!(e.target instanceof Element)) return;
		const screen = e.target.closest(".screen");
		if (screen && screen.scrollHeight > screen.clientHeight) props.pause(true);
	}
	return (
		<div className="devices" id="demo" onWheel={explore} onTouchMove={explore}>
			<div className="desktop yonder-chrome" data-surface="chrome">
				<div className="lights">
					<i />
					<i />
					<i />
				</div>
				<Rail
					current={desktop}
					onSelect={setDesktop}
					labels={labels}
					ariaLabel={ariaLabel}
					renderAvatar={() => <img src={meAvatar} className="avatar" alt="" />}
					meOpen={props.meOpen}
					onOpenMe={() => open("settings")}
					meLabel={t("我", "Profile")}
					settingsLabel={t("设置", "Settings")}
					titlebarInset
				/>
				<div className={`${workspaceCardSurface} pane`} data-surface="base">
					<div className="screen" key={desktop}>
						<Panel {...props} tab={desktop} />
					</div>
				</div>
			</div>
			<div className="phone">
				<div className="status">
					<b ref={props.phoneClock}>08:20</b>
					<i />
					<span>
						<Signal size={15} />
						<Wifi size={14} />
						<BatteryFull size={19} />
					</span>
				</div>
				<div className="phoneheading">
					<img src="/favicon.svg" alt="" />
					{phone === "ai" ? "Yonder" : labels[phone]}
					<button type="button" className="phone-tasks" onClick={() => setTasks(!tasks)}>
						{tasks ? (
							<>
								<ChevronLeft size={16} />
								{t("返回", "Back")}
							</>
						) : (
							<>
								<ListChecks size={16} />
								{labels.tasks}
							</>
						)}
					</button>
				</div>
				<div className="screen" key={phone}>
					<Panel {...props} tab={phone} />
				</div>
				<MobileDock
					root
					showTabs
					composer={null}
					current={phoneTab}
					onSelect={(tab) => {
						setTasks(false);
						setPhone(tab);
					}}
					labels={labels}
					ariaLabel={ariaLabel}
				/>
			</div>
		</div>
	);
}
export function Story({ t, open, added, add, access, setAccess, blocked }: Demo) {
	const [step, show] = useState(0);
	const stage = useRef<HTMLDivElement>(null);
	const [playing, setPlaying] = useState(() => !matchMedia("(prefers-reduced-motion: reduce)").matches);
	const [visible, setVisible] = useState(false);
	const [foreground, setForeground] = useState(!document.hidden);
	useEffect(() => {
		const observer = new IntersectionObserver(([entry]) => setVisible((entry?.intersectionRatio ?? 0) >= 0.45), {
			threshold: [0, 0.45],
		});
		if (stage.current) observer.observe(stage.current);
		const reduce = matchMedia("(prefers-reduced-motion: reduce)");
		const update = () => setPlaying(!reduce.matches);
		const visibility = () => setForeground(!document.hidden);
		document.addEventListener("visibilitychange", visibility);
		reduce.addEventListener("change", update);
		return () => {
			observer.disconnect();
			document.removeEventListener("visibilitychange", visibility);
			reduce.removeEventListener("change", update);
		};
	}, []);
	const running = visible && foreground && !blocked && playing;
	useEffect(() => {
		if (!running) return;
		const timer = setTimeout(() => show((step + 1) % 3), 6000);
		return () => clearTimeout(timer);
	}, [running, step]);
	function takeControl(e: SyntheticEvent) {
		if (!(e.target instanceof Element)) return;
		if (e.target.closest("button:not(.story-play)")) setPlaying(false);
	}

	const choices = [
		[
			t("把零散的日常，串成时间线。", "One story across your apps."),
			t(
				"一张照片，一条微信，一句随口说的明年再来。Yonder 主动把同一天的事整理在一起。",
				"A photo, a message and a promise to return. Yonder brings the pieces of your day together.",
			),
		],
		[
			t("缺了日历，它会先问你。", "It asks for what’s missing."),
			t(
				"要挑一个你有空的周末，Yonder 会建议接入日历。遇到小众工具，它还能为你写专用的连接器。",
				"To find a free weekend, Yonder suggests connecting your calendar. For less common tools, it can write a custom connector.",
			),
		],
		[
			t("到了明年，还记得那句话。", "A year later, it still remembers."),
			t(
				"妈妈生日快到了。Yonder 翻出那次的船和小店，把重游安排好，等你决定。",
				"Mum’s birthday is coming up. Yonder finds the ferry and the café, then drafts a day out for you to review.",
			),
		],
	];
	return (
		<section
			id="story"
			className="story"
			aria-label={t("和妈妈的海边一日游", "A day by the sea with Mum")}
			onPointerDownCapture={takeControl}
			onClickCapture={takeControl}
			onFocusCapture={(e) => {
				if (e.target.matches(":focus-visible")) takeControl(e);
			}}
		>
			<div>
				<h2>
					{t("一句「明年再来」", "One small promise.")}
					<br />
					{t("它记了一整年。", "A year remembered.")}
				</h2>
				<div className="steps">
					{choices.map(([title, body], i) => (
						<button type="button" key={title} onClick={() => show(i)} aria-expanded={step === i}>
							<span>0{i + 1}</span>
							<div>
								<strong>{title}</strong>
								{step === i && <p>{body}</p>}
							</div>
							{step !== i && <Plus size={17} />}
						</button>
					))}
				</div>
			</div>
			<div className="stage" ref={stage}>
				<div className="storyframe" key={step}>
					{step === 0 ? (
						<>
							<button type="button" className="snapshot" onClick={(e) => open(2, e)}>
								<img src={landingPhotos[2]} alt={t("六月的渡轮", "The June ferry")} />
								<span>Portofino, 14.06.26</span>
							</button>
							<button type="button" className="snapshot second" onClick={(e) => open(1, e)}>
								<img src={landingPhotos[1]} alt={t("两份开心果冰淇淋", "Pistachio gelato for two")} />
							</button>
							<button type="button" className="note" onClick={() => open("source")}>
								<BrandIcon name="wechat" size={32} />
								<div>
									<b>{t("妈妈", "Mum")}</b>
									<p>
										{t("明年生日，我们还来这里吃冰淇淋吧。", "Let’s come back for gelato on my birthday next year.")}
									</p>
								</div>
								<ChevronRight size={17} />
							</button>
						</>
					) : step === 1 ? (
						<div className="paper">
							<CalendarDays size={30} />
							<h3>
								{access
									? t("已接入示例日历", "Sample calendar connected")
									: t("看看六月哪天有空？", "Find a free day in June?")}
							</h3>
							<p>
								{access
									? t(
											"6 月 12 日有摄影课，13 日周日一整天都空着。",
											"Photography class on June 12. Sunday the 13th is wide open.",
										)
									: t(
											"允许读取示例日历里的忙闲时间，我就能帮你挑一天和妈妈去海边。",
											"With free/busy times from the sample calendar, I can find a day at the coast with Mum.",
										)}
							</p>
							<div className="actions">
								{access ? (
									<>
										<button type="button" onClick={() => setAccess(false)}>
											{t("断开", "Disconnect")}
										</button>
										<button type="button" className="pill" onClick={() => show(2)}>
											{t("看计划", "See plan")}
											<ArrowRight size={15} />
										</button>
									</>
								) : (
									<>
										<button type="button" onClick={() => show(2)}>
											{t("先跳过", "Skip")}
										</button>
										<button type="button" className="pill" onClick={() => setAccess(true)}>
											{t("允许接入", "Allow")}
										</button>
									</>
								)}
							</div>
						</div>
					) : (
						<div className="paper">
							<button type="button" className="plan-photo" onClick={(e) => open(0, e)}>
								<img src={landingPhotos[0]} alt={t("海边小镇", "Coastal village")} />
							</button>
							<h3>
								{access
									? t("6 月 13 日，带妈妈去海边", "June 13 with Mum")
									: t("和妈妈的海边一日游", "A day by the sea with Mum")}
							</h3>
							<p>
								{access ? t("周日全天有空。", "Sunday is open. ") : t("日期待定。", "Date to be decided. ")}
								{t(
									"坐早船进小镇，在码头吃开心果冰淇淋，中午去蓝格子桌布那家店。",
									"Take the early ferry, stop for pistachio gelato, then lunch at the café with blue checked tablecloths.",
								)}
							</p>
							<button type="button" className="pill" onClick={() => (added ? open("plan") : add(true))}>
								{added ? <Check size={16} /> : <Plus size={16} />}
								{added ? t("查看已存计划", "View saved plan") : t("加入计划", "Save plan")}
							</button>
						</div>
					)}
				</div>
				<div className="story-controls" data-playing={running}>
					<button
						type="button"
						className="story-play"
						onClick={() => setPlaying(!playing)}
						aria-label={playing ? t("暂停轮播", "Pause carousel") : t("自动轮播", "Play carousel")}
					>
						{playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
					</button>
					<div className="story-dots">
						{choices.map(([title], i) => (
							<button type="button" key={title} aria-label={title} aria-current={step === i} onClick={() => show(i)} />
						))}
					</div>
					<button type="button" className="next" onClick={() => show((step + 1) % 3)}>
						{step === 2 ? (
							<>
								<RotateCcw size={15} />
								{t("重新看", "Replay")}
							</>
						) : (
							<>
								{t("接下来", "Next")}
								<ArrowRight size={17} />
							</>
						)}
					</button>
				</div>
			</div>
		</section>
	);
}
export function Modal({ value, open, t, access, setAccess, added, add }: Demo & { value: Detail }) {
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		dialog.current?.showModal();
	}, []);
	return (
		<dialog
			ref={dialog}
			onClose={() => open(null)}
			onPointerDown={(e) => {
				if (e.target === dialog.current) open(null);
			}}
			aria-label={t("示例详情", "Demo details")}
		>
			<div className="modal">
				<button type="button" className="close" onClick={() => open(null)} aria-label={t("关闭", "Close")}>
					<X size={19} />
				</button>
				{value === "settings" ? (
					<>
						<h3>{t("演示设置", "Demo settings")}</h3>
						<label htmlFor="sample-calendar">
							{t("接入示例日历", "Connect sample calendar")}
							<Switch id="sample-calendar" checked={access} onChange={(e) => setAccess(e.target.checked)} />
						</label>
						<p>
							{t(
								"本页全部内容均为虚构示例。不会读取你的聊天、相册或日历。",
								"All examples are fictional. This demo does not read your messages, photos or calendar.",
							)}
						</p>
					</>
				) : (
					<>
						<h3>{t("和妈妈的海边一日游", "A day by the sea with Mum")}</h3>
						<p>
							{access ? t("6 月 13 日 · 周日", "Sunday, June 13") : t("日期待定", "Date to be decided")}
							<br />
							{t("08:20　坐渡轮去小镇", "08:20　Ferry into town")}
							<br />
							{t("09:30　码头的开心果冰淇淋", "09:30　Pistachio gelato on the pier")}
							<br />
							{t("12:30　街角的意面小店", "12:30　Pasta at the corner café")}
						</p>
						<button
							type="button"
							className="pill"
							onClick={() => {
								add(!added);
								open(null);
							}}
						>
							{added ? t("移出计划", "Remove plan") : t("加入计划", "Save plan")}
						</button>
					</>
				)}
			</div>
		</dialog>
	);
}
