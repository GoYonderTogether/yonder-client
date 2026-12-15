import type { pagesEn } from "./pages-en.ts";

type Shape<T> = { [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };

export const pagesZhCN: Shape<typeof pagesEn> = {
	ideas: {
		draft: "写入草稿",
		voteFailed: "反馈未保存，请重试。",
		explore: "探索记录",
		snapshot: "上下文快照 · {{date}}",
		reason: "为什么推荐",
		like: "喜欢",
		more: "更多",
		hide: "不感兴趣",
		sourceDate: "原文 {{date}}",
		original: "查看原文",
		feedback: "赞和踩会调整本次预览中还没看过的同类内容的顺序。再点一次可以撤销。",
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
		allTasks: "全部任务",
	},
};
