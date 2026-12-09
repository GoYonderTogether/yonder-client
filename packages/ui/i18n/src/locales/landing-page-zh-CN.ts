import type { LandingPageMessages } from "./landing-page-en.ts";

export const connectDeviceDownloadZhCN = {
	deviceGuide: "在要连接的设备上安装 Yonder，并登录同一账号。",
	shareDownload: "分享下载链接",
	shareDownloadFailed: "无法分享下载链接。",
	copyDownloadLink: "复制下载链接",
	openDownloadInBrowser: "在浏览器中打开",
	openDownloadBody: "将在浏览器中打开下载链接。",
	openDownloadConfirm: "继续打开",
	openDownloadFailed: "无法打开下载页。",
	supportsConnector: "支持连接器",
};

export const landingZhCN = {
	...connectDeviceDownloadZhCN,
	allDownloads: "全部下载",
	backHome: "Yonder 首页",
	choosePlatform: "不对？手动选",
	copyLink: "复制链接",
	copied: "已复制",
	copyFailed: "复制失败",
	downloadFor: "下载 {{platform}} 版",
	inApp: "在{{app}}中，点右上角 ···，选在浏览器打开。",
	macRequirement: "Apple silicon",
	macNote: "若 macOS 阻止打开，右键选择「打开」。",
	unavailable: "暂未提供",
	useWeb: "用网页版",
	version: "版本 {{version}}",
	windowsRequirement: "64 位 Windows 10 及以上",
	windowsNote: "遇到 SmartScreen 时，选择「更多信息」→「仍要运行」。",
	platforms: { macos: "macOS", windows: "Windows", android: "Android", ios: "iOS", web: "网页版" },
	apps: {
		wechat: "微信",
		qq: "QQ",
		weibo: "微博",
		dingtalk: "钉钉",
		alipay: "支付宝",
		lark: "Lark",
		feishu: "飞书",
	},
};

/**
 * 落地页文案，口径对齐 BP v6（slides.mjs）：
 * 首屏 = 第 6 页；三个场景 = 第 7 页第一阶段三件事；为什么 = 第 3、4 页；
 * 界面 = 第 14 页；控制权 = 第 8 页；演进 = 第 18、19 页。
 * 说 AI 懂人只用「理解」；不放虚构人物；对话和数字均为场景演示。
 */
export const landingPageZhCN: LandingPageMessages = {
	openApp: "打开应用",
	downloadOptions: "下载选项",
	nav: {
		label: "页面导航",
		why: "为什么",
		spaces: "界面",
		trust: "控制权",
		path: "演进",
		signIn: "登录",
		download: "下载",
	},
	hero: {
		title: "你的个人上下文中枢",
		lead: "接入你的照片、录音和聊天。问 AI 什么，它都按你来答。",
		compareLabel: "同一句话，两种结果的对比演示",
		promptLabel: "你只问一句",
		withoutLabel: "不理解你的 AI",
		withLabel: "接上 Yonder 后",
		sourcesLabel: "依据来源",
		scenarios: {
			plan: {
				tab: "日常问答",
				prompt: "苹果支付现在能买哪些写代码的套餐？",
				withoutReply: "为了帮你推荐，先告诉我：你之前订过哪些、怎么评价、预算多少、平时主要写什么语言？",
				withoutNote: "每次开口，都要先被当成陌生人盘问一遍。",
				withReply:
					"你平时主力在终端里开发，上个月的笔记里排除了纯图形界面的工具。按你每月 200 元以内的预算，优先看这两档支持苹果支付的方案。",
				withSources: ["AI 对话", "笔记", "文档"],
			},
			review: {
				tab: "会议复盘",
				prompt: "帮我复盘今天的活动，标出值得再聊的人。",
				withoutReply: "请把你的会议纪要、参会名单或录音文字粘贴给我，我再帮你整理。",
				withoutNote: "记了半天，关键时刻还是要靠自己搬运。",
				withReply:
					"对照你 08:55 拍的议程和 42 分钟录音，整理出三条要点，每条都能点回原话。有两位做硬件陪伴的创业者和你方向互补，跟进草稿已备好，等你确认。",
				withSources: ["照片", "录音", "地点"],
			},
			follow: {
				tab: "跟进提醒",
				prompt: "这周我还有什么没跟进的？",
				withoutReply: "我看不到你的聊天和录音。你可以把待办列给我，我帮你排个优先级。",
				withoutNote: "答应过的事，只能靠你自己记着。",
				withReply:
					"周三聊天里你答应周五前把材料发过去，周四的录音里你也说这周得做完。材料我已经备好，周四晚上提醒你一次，不回就不再追。",
				withSources: ["聊天", "录音", "笔记"],
			},
		},
		memoryKinds: {
			photo: "照片",
			voice: "录音",
			chat: "聊天",
			place: "地点",
			doc: "文档笔记",
			ai: "AI 对话",
		},
	},
	why: {
		title: "你想让 AI 理解你，可你的上下文散在各家平台里",
		lead: "功能抄得走，理解一个人抄不走。",
		moments: {
			before: {
				title: "问之前犹豫",
				body: "它到底理解我多少？这次又要先交代多少背景？",
			},
			during: {
				title: "问的时候被盘问",
				body: "只想问一句，却要先回答一串追问：经历、偏好、标准、预算。",
			},
			after: {
				title: "答完觉得不是在说我",
				body: "建议看起来很完整，却不知道你前几天的经历、眼下的状态和所在的城市。",
			},
		},
		hubTitle: "先理顺已有的，再接住每天新增的",
		hubBody:
			"多数个人 AI 只拿得到接入之后的新内容：接了邮箱，只知道之后的新邮件。经你授权，Yonder 先把已有的相册、录音、笔记和聊天理顺，之后每天安静跟进，不用你手动搬运。",
		hubBadge: "中立的个人上下文中枢",
	},
	spaces: {
		title: "AI 和人共用同一套界面",
		lead: "你只和主 Bot 说要做什么，不用学页面、找功能、管设置。其余页面都是给你安静看的，每样东西只有一个家。",
		tabsLabel: "产品空间",
		items: {
			ai: {
				label: "AI",
				question: "我要说话",
				body: "说话的地方永远在。主 Bot 理解你的全部上下文，替你调用功能、协调其他 AI；按工作、家庭或项目拆出职能 Bot，对外守住各自的边界。",
				demoTitle: "主 Bot · 全局上下文",
				demoSub: "左上角一键切换职能 Bot",
				demoPrompt: "把今天路演的录音要点，补进项目文档里。",
				demoReply: "已整理 14:20 录音里的三条结论，并标出两处待你确认的问题。",
				composerHint: "随时和 Yonder 说一句...",
			},
			memory: {
				label: "记忆",
				question: "我是谁、我经历了什么",
				body: "记忆属于你本人，不属于任何一个 Bot。人生时间线按天记录、按月成章，每条都能点回原始照片、录音或原话，随时可看、可改、可删。",
				cardTitle: "今天 · 12 月 6 日",
				cardBody: "08:55 拍下上午议程并录了整段分享。会后和两位做本地工具的开发者聊了产品方向，互相交换了名片。",
				cardSource: "依据 3 张照片 · 1 段录音 · 12 条消息",
				cardAction: "纠正或查看出处",
			},
			inspire: {
				label: "灵感",
				question: "AI 想给我看什么",
				body: "围绕你正在关注的事，准备有限的读物、洞察与提议。不做无限流，不抢你的注意力，看完就到底。",
				item1Tag: "洞察",
				item1Text: "这周赶发版，你连续三晚凌晨两点后才睡。",
				item2Tag: "提议",
				item2Text: "要不要帮你盯着下周五晚上的机票价格，降价时提醒你一次？",
				item2Btn: "采纳进任务",
				endLine: "今天就这些",
			},
			tasks: {
				label: "任务",
				question: "AI 在后台为我做什么",
				body: "定时任务、持续关注项和一次性委托，全部摆在明面上。平时保持安静，只在真需要你拍板时问一次，不回不再追。",
				row1Title: "每日晨间清单（不超过 200 字）",
				row1Meta: "每天 08:00 · 没事就空着",
				row2Title: "盯场地确认邮件",
				row2Meta: "持续关注中 · 10 分钟前检查过",
				row3Title: "整理 11 月报销发票",
				row3Meta: "其中 1 笔超标，等你确认",
			},
			people: {
				label: "人",
				question: "我和真人的关系",
				body: "纯粹的人和群聊空间，每个人都带着自己的 AI。点一下右上角，就能在「找 TA 本人」和「问 TA 的 AI」之间切换，不打扰也能先聊清楚。",
				personName: "一位联系人",
				personMode: "找 TA 本人",
				botMode: "TA 的 AI · 前台",
				personMsg: "今天聊得很开心，下周二下午方便再约一下吗？",
				botMsg: "我帮你看了下周二下午的空档，也可以先转达你的合作要点。",
			},
		},
	},
	trust: {
		title: "把控制权还给你",
		lead: "用户所见即 AI 所见，私密是人和 AI 之间唯一清晰的墙。",
		lockTitle: "点一下，体验私密墙",
		lockOn: "已设为私密 · 双方 AI 都读不到",
		lockOff: "普通对话 · 你的 AI 可据此持续理解你",
		lockBtnOn: "取消私密",
		lockBtnOff: "设为私密对话",
		lockSample: "这版融资估值和条款先只在我们俩之间同步。",
		pillars: {
			gradual: {
				title: "渐进式授权",
				body: "不一口气索要全部权限。每一项授权都说清「读了能帮你做什么」，由你亲手决定。",
			},
			privacy: {
				title: "私密是唯一的墙",
				body: "对话设为私密，双方 AI 都读不到；记忆里的每个文件，都可以单独设为「仅自己可见」。",
			},
			boundary: {
				title: "克制，不越权",
				body: "主做理解与记忆整理，不激进代办。只在真需要时提醒一次；查不清的留问号，不编造。",
			},
			neutral: {
				title: "透明，且随时可带走",
				body: "不绑单一平台。记了你什么都摆在明面上，随时可看、可改、可删、可带走。",
			},
		},
	},
	path: {
		title: "理解人，人人用得起，最后成为入口",
		lead: "授权、聊天、被记住、后台任务都不收费；带着理解去办事时，再按用量计费。",
		steps: {
			understand: {
				num: "01",
				title: "理解人",
				body: "已有的和每天新增的上下文一起做透：从照片、录音、笔记和聊天起步，第一天就出现「它居然知道」的时刻。",
			},
			afford: {
				num: "02",
				title: "人人用得起",
				body: "用个人 AI 专用的小模型和端侧模型把成本降下来，熟人之间自然连成一张网。",
			},
			gateway: {
				num: "03",
				title: "成为入口",
				body: "带着对你的理解，去不同平台比选、办事，经你确认后直达衣食住行。",
			},
		},
	},
	closing: {
		title: "把你的上下文，收回到自己手里",
		lead: "macOS、Windows、安卓、iPhone 和网页都能用，一个账号同步。",
		get: "获取 Yonder",
		signIn: "已有账号，登录",
		platforms: "支持的平台",
	},
	footer: {
		product: "产品",
		download: "下载",
		web: "网页版",
		signIn: "登录",
		legal: "条款",
		terms: "用户协议",
		privacy: "隐私政策",
		company: "未至之境（武汉）科技有限公司",
		icp: "{{number}}",
		scenes: "页面中的对话和数字均为场景演示。",
	},
};
