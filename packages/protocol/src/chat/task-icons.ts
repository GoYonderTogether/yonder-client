// More specific topics take priority over generic words such as “提醒” and “清单”.
const topics = [
	["recording", "录音、听写和会议纪要", /录音|听写|转写|会议纪要|\b(recordings?|transcripts?|meeting notes)\b/i],
	["mail", "邮件和收件箱", /邮件|邮箱|收件箱|\b(e-?mails?|inbox)\b/i],
	["photo", "照片、相册和摄影", /相册|摄影|照片|\b(photos?|photography|albums?)\b/i],
	["finance", "账单、预算和记账", /账单|预算|记账|报销|\b(budgets?|invoices?|expenses?|finance)\b/i],
	["code", "编程、代码和调试", /编程|代码|调试|\b(code|coding|debug|debugging)\b/i],
	["weather", "天气、气温和降雨", /天气|气温|降雨|下雨|气象|\b(weather|rainfall|temperatures?)\b/i],
	["package", "快递和物流", /快递|包裹|物流|取件|\b(parcels?|packages?|shipments?)\b/i],
	["gift", "礼物和庆祝", /礼物|礼品|送礼|生日|纪念日|\b(gifts?|birthdays?|anniversary|anniversaries)\b/i],
	["pet", "宠物和喂养", /宠物|遛狗|养猫|猫粮|狗粮|喂猫|喂狗|\b(pets?|cats?|dogs?|puppies|puppy|kittens?)\b/i],
	["plant", "绿植和园艺", /绿植|盆栽|园艺|浇花|养花|植物|\b(plants?|gardening|garden)\b/i],
	["cleaning", "清洁和收纳", /清洁|收纳|打扫|家务|洗衣|大扫除|\b(cleaning|chores?|laundry|housekeeping)\b/i],
	["sleep", "睡眠和作息", /睡眠|作息|入睡|睡觉|早睡|午休|\b(sleep|bedtime|naps?)\b/i],
	["health", "健康和就医", /健康|体检|就医|看病|挂号|复诊|服药|吃药|\b(health|checkups?|doctors?|medication)\b/i],
	[
		"fitness",
		"运动和健身",
		/健身|锻炼|跑步|瑜伽|骑行|游泳|运动计划|\b(fitness|workouts?|exercise|running|yoga|cycling|gym)\b/i,
	],
	["music", "音乐和歌单", /音乐|歌单|歌曲|演唱会|听歌|\b(music|songs?|playlists?|concerts?)\b/i],
	["coffee", "咖啡、茶饮和探店", /咖啡|茶饮|茶馆|探店|\b(coffee|tea|cafes?)\b/i],
	[
		"food",
		"美食、餐厅和食谱",
		/美食|餐厅|食谱|菜谱|做饭|[早午晚聚]餐|外卖|\b(food|meals?|recipes?|restaurants?|cooking|breakfast|lunch|dinner)\b/i,
	],
	["shopping", "购物、采购和比价", /购物|采购|比价|买菜|选购|\b(shopping|groceries|grocery|purchases?)\b/i],
	[
		"transport",
		"通勤和交通",
		/通勤|公交|地铁|打车|高铁|火车|交通|停车|\b(commut(?:e|ing)|trains?|bus|buses|subway|metro|taxis?|transport|parking)\b/i,
	],
	[
		"travel",
		"旅行、行程和预订",
		/旅行|旅游|出行|行程|机票|酒店|自驾|[一二三四五六七八九十\d]日游|\b(travel|trips?|itinerary|flights?|hotels?)\b/i,
	],
	["book", "阅读和书单", /读书|阅读|书单|书籍|\b(books?|reading|bookmarks?)\b/i],
	["movie", "影视和片单", /电影|影视|片单|观影|电视剧|追剧|\b(movies?|films?|cinema|tv shows?)\b/i],
	["game", "游戏和娱乐", /游戏|桌游|电竞|\b(games?|gaming|esports)\b/i],
	[
		"study",
		"学习和备考",
		/学习|复习|备考|考试|课程|作业|背单词|\b(study|studying|exams?|courses?|homework|lessons?)\b/i,
	],
	["home", "家居和房屋", /家居|装修|搬家|租房|买房|家电|\b(home|housing|renovations?|furniture)\b/i],
	["idea", "灵感和创意", /灵感|创意|头脑风暴|\b(ideas?|inspiration|brainstorm(?:ing)?)\b/i],
	["research", "调研、检索和分析", /调研|检索|研究|文献|\b(research|surveys?|literature)\b/i],
	["writing", "写作、编辑和文稿", /写作|撰写|文稿|草稿|文案|润色|\b(writing|drafts?|essays?)\b/i],
	["calendar", "日程、预约和提醒", /日程|日历|预约|提醒|\b(calendar|appointments?|reminders?|schedule)\b/i],
	["checklist", "通用任务、清单和待办", /清单|待办|\b(checklists?|to-?dos?)\b/i],
] as const;

/** Only semantic hints go on the wire. Artwork and style belong to the client. */
export const TASK_ICONS = topics.map(([id, note]) => ({ id, note }));
export type TaskIconId = (typeof topics)[number][0];

export function taskIconFor(title: string, iconId?: unknown): TaskIconId {
	const explicit = TASK_ICONS.find(({ id }) => id === iconId);
	if (explicit) return explicit.id;
	const text = title.slice(0, 256);
	return topics.find(([, , match]) => match.test(text))?.[0] ?? "checklist";
}
