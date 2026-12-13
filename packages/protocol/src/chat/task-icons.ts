/** Semantic hints only. A task icon never identifies a sender, application or channel. */
export const TASK_ICONS = [
	{ id: "idea", note: "灵感、创意和头脑风暴" },
	{ id: "travel", note: "旅行路线、出行和预订" },
	{ id: "checklist", note: "通用任务、清单和待办" },
	{ id: "writing", note: "写作、编辑和文稿" },
	{ id: "recording", note: "录音、听写和会议纪要" },
	{ id: "coffee", note: "咖啡、茶饮和探店" },
	{ id: "calendar", note: "日程、预约和提醒" },
	{ id: "research", note: "调研、检索和资料分析" },
	{ id: "code", note: "编程、代码和调试" },
	{ id: "photo", note: "照片、相册和摄影" },
	{ id: "mail", note: "邮件和收件箱" },
	{ id: "finance", note: "账单、预算和记账" },
] as const;

export type TaskIconId = (typeof TASK_ICONS)[number]["id"];

const topics: ReadonlyArray<[TaskIconId, RegExp]> = [
	["recording", /录音|听写|转写|会议纪要|\b(recordings?|transcripts?|meeting notes)\b/i],
	["mail", /邮件|邮箱|收件箱|\b(e-?mails?|inbox)\b/i],
	["photo", /相册|摄影|照片|\b(photos?|photography|albums?)\b/i],
	["finance", /账单|预算|记账|报销|\b(budgets?|invoices?|expenses?|finance)\b/i],
	["coffee", /咖啡|茶饮|茶馆|探店|\b(coffee|tea|cafes?)\b/i],
	[
		"travel",
		/旅行|旅游|出行|行程|机票|酒店|自驾|[一二三四五六七八九十\d]日游|\b(travel|trips?|itinerary|flights?|hotels?)\b/i,
	],
	["calendar", /日程|日历|预约|提醒|\b(calendar|appointments?|reminders?|schedule)\b/i],
	["code", /编程|代码|调试|\b(code|coding|debug|debugging)\b/i],
	["idea", /灵感|创意|头脑风暴|\b(ideas?|inspiration|brainstorm(?:ing)?)\b/i],
	["research", /调研|检索|研究|文献|\b(research|surveys?|literature)\b/i],
	["writing", /写作|撰写|文稿|草稿|文案|润色|\b(writing|drafts?|essays?)\b/i],
];

/** Older tasks can lack an explicit hint. Only a bundled ID may reach the renderer. */
export function taskIconFor(title: string, iconId?: unknown): TaskIconId {
	return (
		TASK_ICONS.find(({ id }) => id === iconId)?.id ??
		topics.find(([, match]) => match.test(title.slice(0, 256)))?.[0] ??
		"checklist"
	);
}
