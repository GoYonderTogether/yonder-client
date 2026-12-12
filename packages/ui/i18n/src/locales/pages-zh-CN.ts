import type { pagesEn } from "./pages-en.ts";

type Shape<T> = { [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };

export const pagesZhCN: Shape<typeof pagesEn> = {
	ideas: {
		adopt: "采纳",
		ignore: "忽略",
		talk: "聊聊",
		discuss: "关于灵感「{{title}}」：",
		end: "今天就这些",
		empty: "还没有灵感。Bot 发现值得做的事，会放在这里。",
		loadFailed: "灵感加载失败",
	},
	people: {
		chats: "聊天",
		search: "搜索人和群聊",
		empty: "还没有聊天",
		selectChat: "选择聊天",
		noMatch: "没有匹配的聊天",
		chatWith: "和{{name}}聊",
		botCaption: "{{name}} · AI",
		addFriend: "加好友",
	},
	ai: {
		switchBot: "切换 Bot",
		manageBots: "管理 Bot",
	},
	sidebar: {
		label: "菜单",
		bots: "我的 Bot",
		running: "进行中",
		scheduled: "定时和目标",
		watches: "关注",
		allTasks: "全部任务",
	},
};
