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
	otherPlatforms: "其他平台",
	chooseDownload: "选择下载平台",
	noInstaller: "请选择要安装 Yonder 的设备。",
	testFlightPaused: "Yonder 公测暂不接收新测试员。请稍后再打开邀请链接。",
	testFlightStore: "在 App Store 下载 TestFlight",
	testFlightFirst: "请在要安装 Yonder 的 iPhone 上下载 Apple 的 TestFlight。",
	testFlightInvite: "打开 Yonder 公测邀请",
	testFlightSecond: "在同一部 iPhone 上打开链接，接受邀请并安装 Yonder。无需另填邀请码。",
	androidPackage: "Android 安装包 · APK",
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
 * 营销落地页文案：聚焦「会主动整理上下文」「第三人称跟拍视角」与「本地优先控制权」。
 * 不虚构人物，页面中的对话与日志均为场景演示。
 */
export const landingPageZhCN: LandingPageMessages = {
	openApp: "打开应用",
	downloadOptions: "下载选项",
	nav: {
		label: "页面导航",
		why: "主动收集",
		spaces: "第三人称视角",
		trust: "控制权",
		signIn: "登录",
		download: "下载",
	},
	hero: {
		title: "记住你走过的每一天",
		download: "下载 Yonder",
		lead: "不用每次手打背景。经你授权，Yonder 主动梳理你散落在相册、录音、聊天和电脑里的存量与增量信息，让每一次讨论、决策和提醒都贴合你此刻的真实处境。",
		compareLabel: "同一句话，两种结果的对比演示",
		promptLabel: "你只问一句",
		withoutLabel: "不了解你的普通 AI",
		withLabel: "接上 Yonder 后",
		sourcesLabel: "依据来源",
		scenarios: {
			think: {
				tab: "思维讨论",
				prompt: "我们现阶段到底值不值得把团队搬去一线城市？",
				withoutReply: "这取决于你的行业、发展阶段、资金储备和个人规划。能先告诉我你目前在哪个城市、做什么业务吗？",
				withoutNote: "哪怕是同一个底层模型，没有上下文也只能给你教科书式套话。",
				withReply:
					"你现在核心成员都在武汉，近两周笔记里反复卡住的是招资深工程而不是办公地。这时候整体搬迁只会拉高消耗，更适合先保留武汉基地、按月高频去北京深圳跑资源。",
				withSources: ["笔记", "AI 对话", "地点"],
			},
			gift: {
				tab: "日常决策",
				prompt: "帮我给朋友挑个周末的生日礼物。",
				withoutReply: "好的！请问 TA 平时喜欢什么、多大年纪、性格如何，你的预算大概是多少？",
				withoutNote: "只想问件小事，结果先被当成陌生人盘问一通。",
				withReply:
					"上个月微信聊天里 TA 提过想换手冲壶，最近又刚搬新家。按你平时 300 元左右的预算，这三款实用又不落俗套，选完就能直接下单。",
				withSources: ["聊天", "照片", "笔记"],
			},
			record: {
				tab: "生活与会议记录",
				prompt: "把今天参加的活动整理一下，生成我回头愿意看的版本。",
				withoutReply: "请把你的录音转文字、现场照片或会议笔记粘贴给我，我再帮你总结要点。",
				withoutNote: "记了一堆素材，真要用时还得自己当搬运工。",
				withReply:
					"结合今天的 42 分钟录音和 6 张随手拍，已经生成了一份“AI 视角朋友圈”日志：三条核心结论都能点回原话，还标出了两位方向互补、值得再约的创业者。",
				withSources: ["录音", "照片", "地点"],
			},
			follow: {
				tab: "跨源跟进",
				prompt: "这周我有没有什么快忘掉的正事？",
				withoutReply: "我看不到你的聊天、相册和录音。你可以把待办列给我，我帮你排优先级。",
				withoutNote: "答应过别人的事散在不同 App 里，忙起来一转眼就漏掉了。",
				withReply:
					"微信里有两位投资人在等新版 BP，相册显示你这两天都在忙线下活动，12 月 5 日的录音里你说过“本周做完下周发”。我先把草稿批注好了，周四晚提醒你一次，不回不再追。",
				withSources: ["聊天", "照片", "录音", "笔记"],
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
		title: "你的经历散在各处，靠自己根本喂不全",
		lead: "多数个人 AI 只能被动等安装后的新消息。Yonder 比其他 AI 更主动，先把你已有的生活理顺。",
		steps: {
			history: {
				num: "01",
				title: "先读存量，打破冷启动",
				body: "经你渐进式授权，先梳理已有的相册、截图、录音与电脑项目文件。不用从零重新认识，第一天就能大致认出你是谁。",
			},
			discover: {
				num: "02",
				title: "主动判断还缺什么信息",
				body: "AI 会自己评估现有资料够不够理解你，主动提示并帮你找到遗漏的信息源——比如电脑里的微信备份、项目文件夹或旅行视频。",
			},
			connector: {
				num: "03",
				title: "没有现成接口？AI 现场写连接器",
				body: "不绑死在几个固定大厂 App 上。在你的设备上按需编写并试跑专属连接器，把能被代码解析的增量上下文持续收拢进来。",
			},
		},
		hubTitle: "中立卡位，把上下文归还给你",
		hubBody:
			"大厂只读自家生态里的那一块数据。Yonder 保持跨平台中立，打通手机、电脑乃至未来随身设备，把零碎痕迹理成只属于你自己的个人时间线。",
		hubBadge: "中立的个人上下文中枢",
	},
	spaces: {
		title: "像有一台跟拍机，把生活理成“第三人称视角”",
		lead: "不是把相册和聊天记成“隔三差五拍了猫”的流水账，而是从人的视角去噪提炼，生成你读起来真正舒服的个人画像与日志——怎么整理、怎么看，都由你选。",
		tabsLabel: "核心体验",
		items: {
			portrait: {
				label: "第三人称日志",
				question: "第一次从外部视角看清自己",
				body: "普通模型拿到杂乱信息只会记流水账。Yonder 用专门面向“理解人”的梳理框架，把你每天的碎片提炼成可读性极强的 AI 视角朋友圈或月度画像，每条都能追溯到原始照片、录音与原话。",
				modeJournal: "跟拍日志视角",
				modePortrait: "月度画像视角",
				journalTitle: "12 月 6 日 · AI 视角日志",
				journalBody:
					"上午跑了一场线下创业沙龙，顺手录了 42 分钟讨论。回看你这几天的对话和笔记，你的关注点明显从“怎么让 AI 干活”转向了“怎么让 AI 先真正懂人”。还有两位聊得投缘的同行待周五前跟进。",
				journalSource: "依据 3 张照片、1 段录音、12 条消息",
				portraitTitle: "近 30 天 · 生活与工作画像",
				portraitBody:
					"核心精力高度集中在产品方向收敛与 Demo 验证上；发版周熬夜频次明显上升，而每次关键的认知突破都来自线下深度对谈后的复盘。",
				portraitSource: "依据 48 张照片、9 段录音、14 篇笔记",
				cardAction: "追溯出处或纠正",
			},
			ai: {
				label: "主助理对话",
				question: "直接开口，不用反复交代前情",
				body: "你只需要和一个懂你全部背景的个人助理聊天。日常问答、思维辩论一开口就能切中要害；遇到复杂任务时，再由它带着精准上下文去调度外部专业 AI 替你办妥。",
				demoTitle: "Yonder · 个人助理",
				demoSub: "已关联你近期的生活与工作上下文",
				demoPrompt: "有点饿了，附近吃点什么合适？",
				demoReply:
					"你昨晚刚吃过重油川菜，又熬夜改了版本。步行十分钟、40 元以内的预算里，拐角那家清汤面馆或广式生滚粥今晚最舒服，不会太腻。",
				composerHint: "随时和 Yonder 说一句...",
			},
			tasks: {
				label: "克制跟进",
				question: "后台安静推进，绝不反复打扰",
				body: "自动识别聊天、录音与笔记里答应过的事，默默帮你把下一步准备好。只在真正需要你拍板的时候提醒一次，不回就不再追。",
				row1Title: "已为两位投资人提前批注 BP v6",
				row1Meta: "关联微信消息、线下活动照片与 12 月 5 日录音",
				row2Title: "周四 20:00 克制提醒一次",
				row2Meta: "到点提醒，不回复不再反复打扰",
				row3Title: "每周日生成本周生活与项目复盘",
				row3Meta: "可随时切换阅读视角或关闭",
			},
		},
	},
	trust: {
		title: "把控制权还给你",
		lead: "用户所见即 AI 所见。私密是一堵清晰的墙，而不是藏在条款里的小字。",
		lockTitle: "点一下，体验私密墙",
		lockOn: "已设为私密 — Yonder 无法读取这段内容",
		lockOff: "普通状态 — Yonder 会据此持续理解你",
		lockBtnOn: "取消私密",
		lockBtnOff: "设为私密",
		lockSample: "这版融资估值和股权安排，先只留在我们两人之间。",
		pillars: {
			local: {
				title: "本地优先存储与索引",
				body: "敏感原件优先留在本机存储索引，避免原件直接上云；配合用户级密钥加密与多层隐私分级隔离。",
			},
			gradual: {
				title: "渐进式授权",
				body: "绝不一口气索要全盘权限。每一项数据源都会说清“读了能帮你做什么”，由你一步步决定。",
			},
			boundary: {
				title: "克制，不越权",
				body: "专注理解人与往前推半步，不做激进代办；查不清的留问号、不编造，不没完没了弹通知。",
			},
			neutral: {
				title: "透明，随时可带走",
				body: "不绑单一平台。记了你什么全摆在明面上，随时可看、可改、可删、可导出带走。",
			},
		},
	},
	closing: {
		title: "把你的上下文，收回到自己手里",
		lead: "在不同设备上登录同一账号，即可同步。",
		get: "体验测试版",
		signIn: "已有账号，登录",
		platforms: "支持的平台",
	},
	footer: {
		product: "产品",
		download: "下载客户端",
		signIn: "登录",
		legal: "条款",
		terms: "用户协议",
		privacy: "隐私政策",
		company: "未至之境（武汉）科技有限公司",
		icp: "{{number}}",
		scenes: "页面中的对话与日志均为场景演示。",
	},
};
