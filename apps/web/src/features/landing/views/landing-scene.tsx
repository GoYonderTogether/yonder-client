import { ArrowRight, BookOpen, ChevronRight, Pause, Play, Plus, RotateCcw } from "lucide-react";
import { type SyntheticEvent, useEffect, useRef, useState } from "react";

import { landingPhotos } from "./landing-photos.ts";
import { Brand, type Copy, type Demo, sources, thumbnails, useNearViewport } from "./landing-sources.tsx";

export function Story({ t, open, blocked }: Demo) {
	const editor = sources(t)[2];
	const choices = [
		[
			t("记住当时的原话", "Find the exact words"),
			t(
				"晚饭时才想起，编辑下午说周一要带什么？点开陈屿的消息，看看你们当时怎么说。",
				"At dinner, you wonder what the editor wanted for Monday. Open Chen Yu’s message to check.",
			),
		],
		[
			t("看看想法是怎么变的", "See what changed"),
			t(
				"把早上的录音和午后的回复放在一起。你想写的第一道菜变了，但两次都提到了妈妈。",
				"Compare your morning recording with your reply. The first dish changed, but Mum is in both stories.",
			),
		],
		[
			t("把聊过的事写成初稿", "Make a first draft"),
			t(
				"试着问一句「用妈妈和那盘番茄面开篇，帮我写一段」。有了开头，就能接着往下写。",
				"Ask Yonder to open with Mum and the tomato pasta. Now you have a paragraph to work from.",
			),
		],
		[
			t("选一段，和对方接着做", "Bring someone in"),
			t(
				"把想听意见的那段挑出来，自己发给陈屿。你们可以一起定下周一的样稿，原始录音留给自己。",
				"Choose what to send Chen Yu for feedback. Agree on Monday’s page together and keep the recording private.",
			),
		],
	];

	const [step, show] = useState(0);
	const stage = useRef<HTMLDivElement>(null);
	const nearby = useNearViewport(stage);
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
		const timer = setTimeout(() => show((step + 1) % choices.length), 6000);
		return () => clearTimeout(timer);
	}, [running, step, choices.length]);
	function takeControl(e: SyntheticEvent) {
		if (!(e.target instanceof Element)) return;
		if (e.target.closest("button:not(.story-play)")) setPlaying(false);
	}

	return (
		<section
			id="story"
			className="story"
			aria-label={t("旅行食谱示例", "Travel cookbook example")}
			onPointerDownCapture={takeControl}
			onClickCapture={takeControl}
			onFocusCapture={(e) => {
				if (e.target.matches(":focus-visible")) takeControl(e);
			}}
		>
			<div>
				<h2>
					{t("一句「周一带张样稿」", "A passing request.")}
					<br />
					{t("有了第一页。", "A first page.")}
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
							<button type="button" className="snapshot" onClick={(e) => open(3, e)}>
								<img src={nearby ? landingPhotos[3] : thumbnails[3]} alt={t("手工番茄面", "Handmade tomato pasta")} />
								<span>Portofino, 14.06.26</span>
							</button>
							<button type="button" className="snapshot second" onClick={(e) => open(1, e)}>
								<img
									src={nearby ? landingPhotos[1] : thumbnails[1]}
									alt={t("两份开心果冰淇淋", "Pistachio gelato for two")}
								/>
							</button>
							<button type="button" className="note" onClick={() => open(editor)}>
								<Brand source={editor} />
								<div>
									<b>{editor.who}</b>
									<p>{editor.text}</p>
								</div>
								<ChevronRight size={17} />
							</button>
						</>
					) : step === 1 ? (
						<div className="paper">
							<BookOpen size={26} />
							<h3>{t("08:20 · 码头录音", "08:20 · Voice note")}</h3>
							<p>
								{t("“第一页就写妈妈最爱的开心果冰淇淋吧。”", "“Let’s start with Mum’s favorite pistachio gelato.”")}
							</p>
							<h3>{t("14:25 · 给陈屿的回复", "14:25 · Your reply")}</h3>
							<p>{editor.reply}</p>
							<button type="button" className="pill" onClick={() => show(2)}>
								{t("看初稿", "Read the draft")}
								<ArrowRight size={15} />
							</button>
						</div>
					) : step === 2 ? (
						<div className="paper">
							<button type="button" className="plan-photo" onClick={(e) => open(3, e)}>
								<img src={landingPhotos[3]} alt={t("手工番茄面", "Tomato pasta")} />
							</button>
							<h3>{t("旅行食谱 · 第一页初稿", "Travel cookbook · Draft")}</h3>
							<p>
								{t(
									"妈妈把蓝格子桌布往我这边拉了拉。我们俩凑到窗边，分一盘比海边的太阳还红的番茄面。",
									"Mum tugged the blue checked tablecloth my way. By the window we shared a plate of tomato pasta redder than the seaside sun.",
								)}
							</p>
						</div>
					) : (
						<div className="paper">
							<h3>{t("给陈屿的消息草稿", "Draft for Chen Yu")}</h3>
							<p>{t("我想用这句开篇，你看怎么样？", "What do you think of this opening?")}</p>
							<p>{t("“妈妈把蓝格子桌布往我这边拉了拉。”", "“Mum tugged the blue checked tablecloth my way.”")}</p>
							<p>
								{t(
									"如果合适，你选一张配图，我来补做法。",
									"If it works, could you pick the photo? I’ll write the recipe.",
								)}
							</p>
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
					<button type="button" className="next" onClick={() => show((step + 1) % choices.length)}>
						{step === choices.length - 1 ? (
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

export function Examples({ t }: { t: Copy }) {
	const cases = [
		[
			t("创业者 · 一天见了五个人", "Founder · Five meetings today"),
			t("大家说的和我上周想的一样吗？", "How did today compare with my idea last week?"),
			t(
				"上周你想加个搜索框。今天三个人都说，会后常忘记自己的承诺。可以这样回访「上次你答应了谁、漏了哪件事？我们一起翻翻当时的记录吧。」",
				"Last week you wanted a search box. Today three people said they forgot promises after meetings. Try asking “Which promise slipped through last time? Can we look back at that conversation together?”",
			),
		],
		[
			t("投资人 · 一周看了二十个项目", "Investor · Twenty pitches this week"),
			t("哪两家值得再聊？下次问什么？", "Which two should I revisit?"),
			t(
				"北岸提过三家试用客户，可以问谁续了费。南巷说交付快了一半，值得看一次从下单到验收的记录。",
				"North Pier mentioned three pilots. Ask who renewed. South Lane said delivery time halved. Ask for an order history.",
			),
		],
		[
			t("销售 · 跟进十几个客户", "Sales rep · A dozen conversations"),
			t("我答应谁今天回信？帮我起个头。", "Who needs a reply today? Start it for me."),
			t(
				"你答应下午给林经理回复。草稿「上次您提到店员换班时容易漏单，周五我带一份交接样表来，咱们一起试试？」",
				"You owe Lin a reply this afternoon. Draft “You mentioned missed orders at shift changes. Could we try a handover sheet on Friday?”",
			),
		],
		[
			t("教授 · 接连参加几场研讨", "Professor · Back-to-back seminars"),
			t("今天的分歧在哪儿？", "Where did the speakers disagree?"),
			t(
				"上午讨论的是学生写得更快了，下午关心的是学生能不能独立修改。下次可以请大家带来同一篇作文的两版草稿。",
				"One group focused on writing speed, the other on independent revision. Ask each group to bring two drafts of the same essay.",
			),
		],
		[
			t("企业主 · 刚聊完员工、供应商和客户", "Owner · Staff, suppliers and customers"),
			t("这批货卡在哪儿？先找谁？", "What’s holding up this order?"),
			t(
				"客户想周五收货，供应商只答应周五发货。先问仓库能否用现货补上，再跟客户确认到货时间。",
				"The customer expects delivery Friday. The supplier only promised to ship Friday. Check warehouse stock before confirming delivery.",
			),
		],
	];
	const [selected, select] = useState(0);
	const example = cases[selected];
	const answer = useRef<HTMLDivElement>(null);
	function choose(index: number) {
		select(index);
		// Measure the new answer, including a repeat click on the initially selected example.
		requestAnimationFrame(() => {
			const panel = answer.current;
			const reply = panel?.querySelector("p");
			if (!panel || !reply) return;
			const firstLine = reply.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(reply).lineHeight);
			if (panel.getBoundingClientRect().top >= 0 && firstLine <= window.innerHeight) return;
			panel.scrollIntoView({ block: "nearest", behavior: "auto" });
		});
	}
	return (
		<section className="story examples" aria-labelledby="examples-title">
			<div>
				<h2 id="examples-title">
					{t("一天聊了很多，", "So many conversations.")}
					<br />
					{t("哪些事值得接着做？", "Where do you pick up?")}
				</h2>
				<div className="steps">
					{cases.map(([who], i) => (
						<button key={who} type="button" aria-pressed={selected === i} onClick={() => choose(i)}>
							<strong>{who}</strong>
							<ChevronRight size={18} />
						</button>
					))}
				</div>
			</div>
			<div ref={answer} className="example-answer" aria-live="polite">
				<small>{t("提问示例", "Example question")}</small>
				<h3>{example?.[1]}</h3>
				<small>{t("Yonder 回答示例", "Sample Yonder response")}</small>
				<p>{example?.[2]}</p>
			</div>
		</section>
	);
}
