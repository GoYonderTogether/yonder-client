import { MessageBubble, MessageRun, SystemNotice } from "@yonder/chat-presentation";
import { ListGroup, ListRow } from "@yonder/ui-components";
import type { TabId } from "@yonder/ui-shell";
import { CalendarDays, Check, MapPin, Plus } from "lucide-react";
import { useEffect, useEffectEvent, useRef } from "react";
import { TimelineDaySection, TimelineHostProvider } from "../../../pages/memory/timeline/timeline-cards.tsx";
import type { TimelineDay, TimelineStep } from "../../../pages/memory/timeline/timeline-types.ts";

import { Brand, type Demo, sources, thumbnails } from "./landing-sources.tsx";

function Timeline({ t, open, period, paused }: Demo) {
	const list = sources(t);
	const quote = (i: 0 | 1 | 2 | 3): TimelineStep => {
		const { brand, label } = list[i];
		return {
			at: list[i].at,
			kind: "message",
			from: { name: list[i].who },
			...(brand ? { source: { brand, label } } : {}),
			text: list[i].text,
		};
	};
	const day: TimelineDay = {
		date: "2026-06-14",
		weekday: t("星期日", "Sunday, June 14"),
		events: [
			{
				part: "morning",
				headline: t("和妈妈坐上了去小镇的第一班船", "The first ferry into town with Mum"),
				steps: [{ at: "08:20", kind: "photo", text: "", photos: ["0", "2", "1"] }, quote(0)],
			},
			{
				part: "noon",
				headline: t("午饭选了街角那家蓝格子桌布的小店", "Lunch at the little café with blue checked tablecloths"),
				steps: [quote(1), { at: "12:30", kind: "photo", text: "", photos: ["3"] }, quote(2)],
			},
			{
				part: "dusk",
				headline: t("在回程的船上，记下一件小事", "A note on the ferry home"),
				steps: [
					quote(3),
					{ at: "18:16", kind: "recording", text: t("妈妈说，开心果的最好吃。", "Mum said pistachio was the best.") },
					{ at: "18:16", kind: "photo", text: "", photos: ["2"] },
				],
			},
		],
	};
	const root = useRef<HTMLDivElement>(null);
	const instant = useEffectEvent(() => paused);
	useEffect(() => {
		const screen = root.current?.closest<HTMLElement>(".screen");
		if (!screen || !root.current) return;
		const part = ["morning", "morning", "noon", "noon", "dusk"][period];
		const quoteIndex = [null, 0, null, 2, null][period];
		const item =
			quoteIndex == null
				? root.current.querySelector(`[data-part="${part}"]`)
				: root.current.querySelectorAll(".tl-msg")[quoteIndex];
		if (!screen.clientHeight || !item) return;
		screen.dataset.seek = part;
		const offset = item.getBoundingClientRect().top - screen.getBoundingClientRect().top + screen.scrollTop;
		screen.scrollTo({
			top: period === 0 ? 0 : offset - (quoteIndex != null ? 105 : 50),
			behavior: instant() || matchMedia("(prefers-reduced-motion:reduce)").matches ? "instant" : "smooth",
		});
	}, [period]);
	return (
		<div ref={root}>
			<TimelineHostProvider
				value={{
					photos: (s) => ({
						total: s.photos?.length ?? 0,
						nodes: (s.photos ?? []).map((n) => (
							<button type="button" key={n} className="memory-thumb" onClick={(e) => open(Number(n), e)}>
								<img
									loading={n === "3" ? "lazy" : "eager"}
									src={thumbnails[Number(n)]}
									alt={`${t("查看照片", "Open photo")} ${Number(n) + 1}`}
								/>
							</button>
						)),
					}),
					onMessage: (step) => {
						const source = list.find((s) => s.at === step.at);
						if (source) open(source);
					},
				}}
			>
				<TimelineDaySection day={day} />
			</TimelineHostProvider>
		</div>
	);
}
function Bubble({ self = false, children }: { self?: boolean; children: React.ReactNode }) {
	return (
		<MessageRun as="div" self={self}>
			<MessageBubble as="div" self={self}>
				{children}
			</MessageBubble>
		</MessageRun>
	);
}
function Chat({ t, open, added, add, access, setAccess, period }: Demo) {
	const index = [0, 0, 1, 2, 0][period];
	const list = sources(t);
	const s = list[index ?? 0] ?? list[0];
	const img = [0, 1, 3, 3, 2][period] ?? 0;
	const pair =
		[
			[
				t("和妈妈到码头了，今天先去哪儿？", "Mum and I are at the pier. Where first?"),
				t(
					"先沿海边走走吧。你上次收藏的冰淇淋店就在钟楼下。",
					"Walk along the harbor. The gelato shop you saved is below the bell tower.",
				),
			],
			[
				t("妈妈说下次还想来。", "Mum wants to come back."),
				t(
					"记下了。明年她生日，带她回来吃开心果冰淇淋。",
					"I’ll remember. Back here for pistachio gelato on her birthday next year.",
				),
			],
			[
				t("这家店是谁推荐的来着？", "Who recommended this café?"),
				t(
					"阿澈。他说手工番茄面最好吃，我把店名和照片一起收好了。",
					"Kai recommended the tomato pasta. I saved the name with your photo.",
				),
			],
			[
				t("周一的选题会，我要带什么？", "What should I bring to the pitch meeting?"),
				t(
					"陈屿想先看一页旅行食谱。你说过，想用今天这盘番茄面开篇。",
					"Chen Yu asked for a page of your travel cookbook. You wanted to start with today’s pasta.",
				),
			],
			[
				t("把今天最重要的事记下来。", "Remember what mattered today."),
				t(
					"你和妈妈约好明年生日回到海边。坐早班船，再去那家冰淇淋店。",
					"You promised Mum a birthday trip next year. The early ferry and that gelato shop.",
				),
			],
		][period] ?? [];
	return (
		<div className="chat" key={period}>
			<SystemNotice as="div">{["08:20", "09:46", "12:30", "14:25", "17:08"][period]}</SystemNotice>
			<Bubble self>{pair[0]}</Bubble>
			<Bubble>{pair[1]}</Bubble>
			<button type="button" className="chat-photo" onClick={(e) => open(img, e)}>
				<img src={thumbnails[img]} alt={t("旅途照片", "Trip photo")} />
			</button>
			{period > 0 && (
				<button type="button" className="inline-action" onClick={() => open(s)}>
					<Brand source={s} size={16} />
					{t("查看", "View ")}
					{s.label}
					{t("原话", " message")}
				</button>
			)}
			{period === 4 && (
				<>
					<button type="button" className="inline-action" onClick={() => setAccess(!access)}>
						<CalendarDays size={15} />
						{access ? t("断开示例日历", "Disconnect calendar") : t("接入示例日历", "Connect calendar")}
					</button>
					<button type="button" className="inline-action" onClick={() => (added ? open("plan") : add(true))}>
						{added ? <Check size={16} /> : <Plus size={16} />}
						{added ? t("已加入计划 · 查看", "View saved plan") : t("加入计划", "Save plan")}
					</button>
				</>
			)}
		</div>
	);
}
export function Panel(props: Demo & { tab: TabId }) {
	const { tab, t, open, added, period } = props;
	if (tab === "memory") return <Timeline {...props} />;
	if (tab === "ai") return <Chat {...props} />;
	const list = sources(t);
	const source = list[[0, 0, 1, 2, 3][period] ?? 0] ?? list[0];
	const img = [0, 1, 3, 3, 2][period] ?? 0;
	const idea = [
		t("画一张港口的散步地图", "Sketch a map of the harbor"),
		t("每年生日，和妈妈尝一种新口味", "A new birthday flavor with Mum every year"),
		t("把蓝格子桌布画进菜单", "Sketch the blue tablecloth for a menu"),
		t("做一本旅行食谱，从番茄面开始。", "A travel cookbook starting with tomato pasta."),
		t("给妈妈做一本海边相册", "Make Mum a coastal photo book"),
	][period];
	const todo = [
		t("收藏码头附近的小店", "Save a place near the pier"),
		t("记下妈妈最喜欢的口味", "Record Mum’s favorite flavor"),
		t("给阿澈发张午餐照片", "Send Kai a picture of lunch"),
		t("周一交旅行食谱样稿", "Bring a cookbook page on Monday"),
		t("核对返程船票", "Check the return ferry"),
	][period];
	return (
		<div className="ideas" key={period}>
			<h3>{tab === "ideas" ? t("灵感", "Ideas") : t("任务", "Tasks")}</h3>
			{tab === "ideas" ? (
				<ListGroup appearance="plain">
					<ListRow
						onClick={(e) => open(img, e)}
						title={
							<>
								<img src={thumbnails[img]} alt="" />
								{idea}
							</>
						}
						wrapTitle
					/>
					<ListRow
						leading={<MapPin size={17} />}
						title={t("明年六月，再去海边。", "Back to the coast next June.")}
						wrapTitle
						chevron
						onClick={() => open("plan")}
					/>
				</ListGroup>
			) : (
				<ListGroup>
					<ListRow
						leading={period ? <Brand source={source} size={24} /> : <MapPin size={19} />}
						title={todo}
						subtitle={period ? source.who : t("今天", "Today")}
						wrapTitle
						chevron
						onClick={(e) => (period ? open(source) : open(0, e))}
					/>
					<ListRow
						leading={<CalendarDays size={21} />}
						title={
							added
								? t("已加入计划 · 和妈妈去海边", "Saved · Back to the coast with Mum")
								: t("待确认 · 妈妈的生日安排", "For review · Mum’s birthday")
						}
						chevron
						wrapTitle
						onClick={() => open("plan")}
					/>
				</ListGroup>
			)}
		</div>
	);
}
