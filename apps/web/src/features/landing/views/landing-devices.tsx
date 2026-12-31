import { MobileDock, Rail, type TabId, workspaceCardSurface } from "@yonder/ui-shell";
import { lazy, Suspense, type SyntheticEvent, useEffect, useRef, useState } from "react";
import meAvatar from "./media/avatars/me.jpg";
import "../../../pages/memory/timeline/timeline-cards.css";
import "../../../pages/memory/timeline/timeline-part-icons.css";
import { BatteryFull, ChevronLeft, ListChecks, Signal, Wifi } from "lucide-react";

import { type Copy, type Demo, thumbnails, useNearViewport } from "./landing-sources.tsx";

const Panel = lazy(async () => ({ default: (await import("./landing-panels.tsx")).Panel }));

// Keep the real shell, clocks and photo targets available as the full interactive timeline loads.
function Morning({ t, open }: Demo) {
	return (
		<div className="tl-card">
			<div className="tl-body">
				<h3 className="tl-card-title">
					{t("在早班船上，录下旅行食谱的开头", "A voice note for the cookbook on the early ferry")}
				</h3>
				<div className="tl-step-photo">
					<div className="tl-strip tl-strip-3">
						{[0, 2, 1].map((i) => (
							<button type="button" className="memory-thumb" key={i} onClick={(e) => open(i, e)}>
								<img src={thumbnails[i]} alt={`${t("查看照片", "Open photo")} ${i + 1}`} />
							</button>
						))}
					</div>
				</div>
			</div>
		</div>
	);
}

const navLabels = (t: Copy) => ({
	ai: "AI",
	memory: t("时间线", "Timeline"),
	tasks: t("持续关注", "Following"),
});
export function Scene(props: Demo & { meOpen: boolean }) {
	const { t, open } = props;
	const root = useRef<HTMLDivElement>(null);
	const nearby = useNearViewport(root);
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
		<div ref={root} className="devices" id="demo" data-theme="light" onWheel={explore} onTouchMove={explore}>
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
						{nearby && (
							<Suspense fallback={<Morning {...props} />}>
								<Panel {...props} tab={desktop} />
							</Suspense>
						)}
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
					{phone === "ai" || phone === "people" ? "Yonder" : labels[phone]}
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
					{nearby && (
						<Suspense fallback={<Morning {...props} />}>
							<Panel {...props} tab={phone} />
						</Suspense>
					)}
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
