import type { pagesEn } from "./pages-en.ts";

type Shape<T> = { [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };

export const pagesZhCN: Shape<typeof pagesEn> = {
	ideas: { explore: "探索记录", snapshot: "上下文快照 · {{date}}" },
	people: {
		inviteNewUser: "对方还没注册时使用",
		inviteInstructions: "注册时填写邀请码。注册后，仍需扫码或搜索手机号添加好友。",
		directRead: "双方主助理可查聊天，不会插话",
		groupRead: "成员主助理可查群聊，不会插话",
		mixedHistory: "在此群发消息可能唤醒助理，当前仅可查看记录。",
		newHumanGroup: "新建真人群",
		groupChosen: "已选联系人",
		groupDone: "完成（{{count}}）",
		groupMinimum: "至少选择两位好友",
		noFriends: "还没有好友",
		oneMoreFriend: "再添加一位好友",
		groupRequiresFriends: "创建群聊需要至少两位好友。",
		friendsLoadFailed: "好友列表加载失败",
		groupOneMore: "还需选择一位好友",
		forwardCopy: "转发会发送副本，撤回原消息不会收回副本。",

		chats: "消息",
		directory: "通讯录",
		search: "搜索人和群聊",
		empty: "还没有聊天",
		selectChat: "选择聊天",
		noMatch: "没有匹配的聊天",
		chatWith: "和{{name}}聊",
		botCaption: "{{name}} · AI",
		addFriend: "加好友",
	},
	ai: {},
};
