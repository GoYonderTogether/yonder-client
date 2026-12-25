export type TopicStatus = "running" | "waiting" | "done";

export interface SourceQuote {
	id: string;
	label: string;
	origin: string;
	at: string;
	excerpt: string;
}

export interface DeliverableSection {
	id: string;
	heading: string;
	body: string;
	source?: SourceQuote;
}

export interface DeliverableDoc {
	filename: string;
	version: number;
	updatedAt: string;
	summary: string;
	sections: DeliverableSection[];
}

export interface ExecutionStep {
	id: string;
	label: string;
	detail: string;
	state: "done" | "active" | "pending";
}

export interface TopicItem {
	id: string;
	title: string;
	status: TopicStatus;
	statusLine: string;
	steps: ExecutionStep[];
	deliverable: DeliverableDoc;
}

export interface ChatActionOption {
	id: string;
	label: string;
}

export interface TopicMessage {
	id: string;
	sender: "user" | "bot";
	text: string;
	at: string;
	/** Primary chat messages live in `main`; focused follow-ups live inside `topic`. */
	origin: "main" | "topic";
	topicId?: string;
	/** Shows a compact deliverable/result card in the stream. */
	card?: {
		kind: "deliverable" | "confirm";
		title: string;
		detail: string;
		version?: number;
		fromTopicSync?: boolean;
		options?: ChatActionOption[];
		selectedOptionId?: string;
	};
	replyTo?: {
		id: string;
		sender: "user" | "bot";
		snippet: string;
		topicId?: string;
	};
}

export interface DemoState {
	topics: Record<string, TopicItem>;
	messages: TopicMessage[];
}

export function createInitialDemoState(): DemoState {
	return {
		topics: {
			"quote-sheet": {
				id: "quote-sheet",
				title: "春季客户报价单整理",
				status: "running",
				statusLine: "正在核对旧合同价格表，可随时补充修改",
				steps: [
					{
						id: "s1",
						label: "读取桌面「2026 春季客户」目录",
						detail: "已找到去年的三份报价 PDF 和一份备注文档",
						state: "done",
					},
					{
						id: "s2",
						label: "对齐套餐单价与交付周期",
						detail: "基础版、团队版价格已按 2026 新标准整理",
						state: "done",
					},
					{
						id: "s3",
						label: "等待复核最终总预算与付款节点",
						detail: "默认按 6.2 万估算，等你确认是否压到 5 万内",
						state: "active",
					},
				],
				deliverable: {
					filename: "春季报价单_v1.md",
					version: 1,
					updatedAt: "14:22",
					summary: "含三档套餐对比、交付周期和 3-4-3 付款节点，总预算暂列 6.2 万。",
					sections: [
						{
							id: "sec-scope",
							heading: "一、交付范围",
							body: "包含品牌梳理、桌面与移动端页面设计、前端联调与上线验收，不含定制插画拍摄。",
							source: {
								id: "src-wechat-1",
								label: "微信原话",
								origin: "客户群 · 林经理",
								at: "12月23日 17:40",
								excerpt: "“我们这次只要核心展示站和手机端适配，拍摄自己这边找摄影师。”",
							},
						},
						{
							id: "sec-budget",
							heading: "二、预算明细（初稿）",
							body: "总预算 6.2 万元：设计阶段 2.4 万、前端联调 2.6 万、上线与 3 个月维护 1.2 万。",
							source: {
								id: "src-file-1",
								label: "旧报价 PDF 第 2 页",
								origin: "工作目录 · 2025春季报价.pdf",
								at: "12月25日 14:15",
								excerpt: "同类项目 2025 年标准报价为 6.5 万，老客户复购可给到 9.5 折。",
							},
						},
						{
							id: "sec-payment",
							heading: "三、付款节点",
							body: "合同签订付 30%，设计定稿付 40%，上线验收付 30%。交付周期约 6 周。",
						},
					],
				},
			},
			"meeting-notes": {
				id: "meeting-notes",
				title: "周四同步会纪要",
				status: "done",
				statusLine: "已整理完毕 · 共 3 条结论与待办",
				steps: [
					{
						id: "m1",
						label: "读取 42 分钟录音转写",
						detail: "识别出 3 位发言人并过滤寒暄片段",
						state: "done",
					},
					{
						id: "m2",
						label: "核对关键日期与责任人",
						detail: "与日历及聊天里的补充确认一致",
						state: "done",
					},
					{
						id: "m3",
						label: "生成可追溯纪要文档",
						detail: "已关联 2 处录音原话和 1 处微信补充",
						state: "done",
					},
				],
				deliverable: {
					filename: "周四同步会纪要.md",
					version: 1,
					updatedAt: "11:05",
					summary: "明确下周二上线新版登录页，小何负责动效，陈工整理移动端回归用例。",
					sections: [
						{
							id: "m-sec-1",
							heading: "一、登录页改版排期",
							body: "周四前完成新版登录页的动效验收，周五冻结发布分支，下周二上午灰度上线。",
							source: {
								id: "src-audio-1",
								label: "00:03 录音原文",
								origin: "项目同步会录音",
								at: "周四 10:03",
								excerpt: "“动效这块我们周四前一定过一遍，不然周五封版会拖到下周。”",
							},
						},
						{
							id: "m-sec-2",
							heading: "二、移动端回归分工",
							body: "陈工整理 iOS 与 Android 回归用例，重点核验弱网重试与草稿保留。",
							source: {
								id: "src-audio-2",
								label: "00:12 录音原文",
								origin: "项目同步会录音",
								at: "周四 10:12",
								excerpt: "“我把弱网下发消息重试和切后台草稿这几条单拎出来先测。”",
							},
						},
						{
							id: "m-sec-3",
							heading: "三、会后补充",
							body: "演示账号统一走隔离环境，避免把测试通知发到正式群。",
							source: {
								id: "src-wx-2",
								label: "微信原话",
								origin: "陈工私聊",
								at: "周四 11:00",
								excerpt: "“对了，演示都用体验账号，别误发到客户群。”",
							},
						},
					],
				},
			},
			"hangzhou-trip": {
				id: "hangzhou-trip",
				title: "下周去杭州行程",
				status: "waiting",
				statusLine: "等你确认车次 · 其他信息已备好",
				steps: [
					{
						id: "h1",
						label: "查看下周二日程空档",
						detail: "周二上午无会，14:30 有客户面谈",
						state: "done",
					},
					{
						id: "h2",
						label: "检索早班高铁余票",
						detail: "08:15 班次仅剩二等座，11:40 抵达东站",
						state: "active",
					},
				],
				deliverable: {
					filename: "杭州行程草稿.md",
					version: 1,
					updatedAt: "15:10",
					summary: "周二早去周三晚回，下午客户面谈已预留缓冲，只差确认去程车次。",
					sections: [
						{
							id: "h-sec-1",
							heading: "一、去程建议",
							body: "周二 08:15 高铁（预计 11:40 到杭州东站），给午饭和去西湖区留足 2 小时。",
						},
						{
							id: "h-sec-2",
							heading: "二、客户面谈",
							body: "周二 14:30 在西溪园区，需提前准备春季报价单定稿。",
						},
					],
				},
			},
		},
		messages: [
			{
				id: "m-1",
				sender: "user",
				origin: "main",
				topicId: "meeting-notes",
				at: "10:58",
				text: "帮我把周四那个项目同步会录音理成纪要，重点标出截止时间和分工。",
			},
			{
				id: "m-2",
				sender: "bot",
				origin: "main",
				topicId: "meeting-notes",
				at: "11:05",
				text: "纪要整理好了：下周二灰度上线，小何周四前过动效，陈工负责移动端回归。",
				card: {
					kind: "deliverable",
					title: "周四同步会纪要.md",
					detail: "3 条结论与待办 · 含 3 处原文引用",
					version: 1,
				},
			},
			{
				id: "m-3",
				sender: "user",
				origin: "main",
				topicId: "quote-sheet",
				at: "14:12",
				text: "帮我按去年春季那几份 PDF 理一份新的客户报价单，先把框架搭出来。",
			},
			{
				id: "m-4",
				sender: "bot",
				origin: "main",
				topicId: "quote-sheet",
				at: "14:22",
				text: "初稿先按 6.2 万搭好了，旧合同 PDF 和客户群的补充要求都对上了。",
				card: {
					kind: "deliverable",
					title: "春季报价单_v1.md",
					detail: "总预算 6.2 万 · 3-4-3 付款节点",
					version: 1,
				},
			},
			{
				id: "m-5",
				sender: "user",
				origin: "topic",
				topicId: "quote-sheet",
				at: "14:28",
				text: "维护期先按 3 个月算，不要把定制插画写进去。",
			},
			{
				id: "m-6",
				sender: "bot",
				origin: "topic",
				topicId: "quote-sheet",
				at: "14:29",
				text: "好，维护期保留 3 个月，范围里已写明不含定制插画拍摄。这一句改动只在当前事情里记下了，没刷主聊。",
			},
			{
				id: "m-7",
				sender: "user",
				origin: "main",
				at: "14:45",
				text: "晚上想吃点清淡热乎的，推荐两样。",
			},
			{
				id: "m-8",
				sender: "bot",
				origin: "main",
				at: "14:45",
				text: "可以看看番茄菌菇汤面（少油加个溏心蛋），或者山药排骨汤配米饭，吃完胃会舒服很多。",
			},
			{
				id: "m-9",
				sender: "user",
				origin: "main",
				topicId: "hangzhou-trip",
				at: "15:08",
				text: "帮我看看下周二去杭州的车次，下午两点半要见客户。",
			},
			{
				id: "m-10",
				sender: "bot",
				origin: "main",
				topicId: "hangzhou-trip",
				at: "15:10",
				text: "周二 08:15 高铁只剩二等座，按这班记进计划吗？",
				card: {
					kind: "confirm",
					title: "确认去程车次",
					detail: "08:15 发车 · 11:40 抵达杭州东站 · 距面谈约 2h50m",
					options: [
						{ id: "opt-morning", label: "按这班记" },
						{ id: "opt-afternoon", label: "帮我看下午的" },
					],
				},
			},
		],
	};
}

export function snippetOf(text: string): string {
	const cleaned = text.replace(/\s+/g, " ").trim();
	const chars = Array.from(cleaned);
	return chars.length <= 42 ? cleaned : `${chars.slice(0, 42).join("")}…`;
}

export function formatClock(): string {
	const now = new Date();
	return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

export function topicMessageCount(messages: readonly TopicMessage[], topicId: string): number {
	return messages.filter((message) => message.topicId === topicId && !message.card?.fromTopicSync).length;
}

export function buildSimulatedReply(params: {
	topic: TopicItem;
	userText: string;
	origin: "main" | "topic";
	syncToMain: boolean;
}): {
	updatedTopic: TopicItem;
	botReplyText: string;
	resultCard?: TopicMessage["card"];
	shouldEmitToMain: boolean;
} {
	const { topic, userText, origin, syncToMain } = params;
	const now = formatClock();
	const budgetMatch = userText.match(/(\d+(?:\.\d+)?)\s*万/);
	const triggersFinal = /改|终稿|定稿|确定|预算|发主聊|同步|更新/.test(userText);

	if (triggersFinal || budgetMatch) {
		const nextVersion = topic.deliverable.version + 1;
		const budgetLabel = budgetMatch ? `${budgetMatch[1]} 万` : "最新调整";
		const nextFilename = topic.deliverable.filename.replace(/_v\d+(\.md)$/, `_v${nextVersion}$1`);
		const finalFilename =
			nextFilename === topic.deliverable.filename ? `${topic.title}_v${nextVersion}.md` : nextFilename;
		const updatedSections = topic.deliverable.sections.map((section, index) => {
			if (budgetMatch && section.heading.includes("预算")) {
				return {
					...section,
					heading: `二、预算明细（v${nextVersion}）`,
					body: `已按你的要求调整总预算为 ${budgetMatch[1]} 万元，设计、联调与维护按同比例压缩，保留核心交付与 3 个月维护。`,
				};
			}
			if (!budgetMatch && index === topic.deliverable.sections.length - 1) {
				return {
					...section,
					body: `${section.body}\n最新补充（${now}）：${userText}`,
				};
			}
			return section;
		});
		const isDone = /终稿|定稿|确定/.test(userText);
		const updatedTopic: TopicItem = {
			...topic,
			status: isDone ? "done" : topic.status,
			statusLine: isDone ? `已定稿 v${nextVersion} · ${now} 同步回主聊` : `已更新 v${nextVersion} · ${now}`,
			steps: topic.steps.map((step) => ({ ...step, state: "done" as const })),
			deliverable: {
				...topic.deliverable,
				filename: finalFilename,
				version: nextVersion,
				updatedAt: now,
				summary: budgetMatch
					? `总预算已改为 ${budgetLabel}，已产出 v${nextVersion} 版本。`
					: `已根据「${snippetOf(userText)}」更新为 v${nextVersion}。`,
				sections: updatedSections,
			},
		};
		return {
			updatedTopic,
			botReplyText: budgetMatch ? `已按 ${budgetLabel} 重算并更新到 ${finalFilename}。` : `已更新到 ${finalFilename}。`,
			resultCard: {
				kind: "deliverable",
				title: finalFilename,
				detail: updatedTopic.deliverable.summary,
				version: nextVersion,
			},
			shouldEmitToMain: origin === "main" || syncToMain || isDone || Boolean(budgetMatch),
		};
	}

	return {
		updatedTopic: {
			...topic,
			statusLine: `${now} 已收到新补充`,
		},
		botReplyText:
			origin === "topic"
				? `记下了，先只在「${topic.title}」里继续改，不会刷到主聊。等你拍板出新版时，我再把结果卡送回主聊。`
				: `已收到并同步进「${topic.title}」。点开下方那行进度就能看到全部上下文。`,
		shouldEmitToMain: origin === "main" || syncToMain,
	};
}
