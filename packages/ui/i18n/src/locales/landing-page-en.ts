export const connectDeviceDownloadEn = {
	deviceGuide: "Install Yonder on the device you want to connect and sign in to the same account.",
	sameSystem: "Another device with the same operating system",
	downloadCopied: "Link copied. Open it on the other device.",
	manualCopy: "Copy failed. Select and copy this link.",
	shareDownload: "Share download link",
	shareDownloadFailed: "Could not share the download link.",
	copyDownloadLink: "Copy download link",
	openDownloadInBrowser: "Open in browser",
	openDownloadBody: "The download link will open in your browser.",
	openDownloadConfirm: "Continue to browser",
	openDownloadFailed: "Could not open the download page.",
	supportsConnector: "Supports connectors",
};

export const landingEn = {
	...connectDeviceDownloadEn,
	otherPlatforms: "Other platforms",
	chooseDownload: "Choose a platform",
	noInstaller: "Choose the device you want to install Yonder on.",
	testFlightStore: "Download TestFlight",
	testFlightLogin: "Sign in to get the beta link",
	testFlightInvite: "Join the Yonder beta",
	install: {
		windows: "Open the .exe file, choose English or Simplified Chinese, then follow the prompts.",
		macos: "Open the .dmg file and drag Yonder to Applications.",
		android: "Open the downloaded APK and tap Install.",
	},
	androidPackage: "Android installer · APK",
	allDownloads: "All downloads",
	backHome: "Yonder home",
	choosePlatform: "Wrong platform? Choose manually",
	copyLink: "Copy link",
	copied: "Copied",
	copyFailed: "Could not copy",
	downloadFor: "Download for {{platform}}",
	inApp: "In {{app}}, tap ··· and choose Open in browser.",
	macRequirement: "Apple silicon",
	unavailable: "Not available",
	version: "Version {{version}}",
	unsupportedWindows: "Yonder requires 64-bit Windows 10 or later. Open the download link on another device.",
	windowsRequirement: "64-bit Windows 10+",
	platforms: { macos: "macOS", windows: "Windows", android: "Android", ios: "iOS", web: "Web" },
	apps: {
		wechat: "WeChat",
		qq: "QQ",
		weibo: "Weibo",
		dingtalk: "DingTalk",
		alipay: "Alipay",
		lark: "Lark",
		feishu: "Feishu",
	},
};

/**
 * Landing page copy: proactive personal context hub, third-person life perspective,
 * and local-first trust. No invented people; conversations and entries are illustrative scenes.
 */
export const landingPageEn = {
	downloadOptions: "Download options",
	nav: {
		label: "Page sections",
		why: "Proactive Hub",
		spaces: "Perspective",
		trust: "Control",
		download: "Download",
	},
	hero: {
		title: "helps you follow through.",
		download: "Download Yonder",
		lead: "Stop pasting background into every chat. With your permission, Yonder actively gathers and organizes your photos, recordings, chats, and files so every answer fits your real life.",
		compareLabel: "Interactive comparison: same question, two results",
		promptLabel: "You ask once",
		withoutLabel: "An AI without your context",
		withLabel: "With Yonder",
		sourcesLabel: "Grounded in",
		scenarios: {
			think: {
				tab: "Deep discussion",
				prompt: "Is it actually worth relocating to a bigger city right now for this next step?",
				withoutReply:
					"That depends on your industry, career stage, living costs, and personal goals. Could you tell me which city you live in and what you're working on?",
				withoutNote: "Same model, textbook answer—disconnected from where you actually stand.",
				withReply:
					"Given your team is anchored in Wuhan and your recent notes point to recruiting senior engineers as the real bottleneck, moving your whole base now adds burn without fixing distribution. Short monthly trips to Beijing or Shenzhen fit your current stage better.",
				withSources: ["Notes", "AI threads", "Places"],
			},
			gift: {
				tab: "Everyday choices",
				prompt: "Help me pick a birthday gift for my friend this weekend.",
				withoutReply: "Sure! What are their hobbies, style, and age, and what budget do you have in mind?",
				withoutNote: "Every simple ask turns into a questionnaire.",
				withReply:
					"They mentioned wanting a pour-over kettle in last month's WeChat thread and just moved into a new apartment. Within your usual ¥300 budget, these three options fit without feeling generic.",
				withSources: ["Chats", "Photos", "Notes"],
			},
			record: {
				tab: "Life & meetings",
				prompt: "Turn today's offline meetup into something I actually want to read back.",
				withoutReply: "Paste your transcript, photos, or notes here and I will summarize them into bullet points.",
				withoutNote: "You captured the day, yet you still have to haul everything over by hand.",
				withReply:
					"From your 42-minute recording and 6 photos, today's AI journal entry is ready—three sharp takeaways linked back to exact quotes, plus two builders whose problems overlap with yours.",
				withSources: ["Recordings", "Photos", "Places"],
			},
			follow: {
				tab: "Cross-source follow-up",
				prompt: "What am I about to drop this week?",
				withoutReply: "I cannot see your chats, photos, or recordings. List your tasks and I will help sort them.",
				withoutNote: "Scattered commitments stay invisible until it is too late.",
				withReply:
					"Two investors asked for the deck in WeChat, your photos show you were tied up at an offline event for two days, and your recording set a Friday finish line. I annotated the latest draft and set one calm reminder for Thursday night.",
				withSources: ["Chats", "Photos", "Recordings", "Notes"],
			},
		},
		memoryKinds: {
			photo: "Photos",
			voice: "Recordings",
			chat: "Chats",
			place: "Places",
			doc: "Docs & notes",
			ai: "AI threads",
		},
	},
	why: {
		title: "Your life is scattered across apps. You cannot feed it to AI by hand.",
		lead: "Most personal agents only watch what happens after you install them. Yonder starts by making sense of what you already have.",
		steps: {
			history: {
				num: "01",
				title: "Read your history first, break cold start",
				body: "With your permission, Yonder starts from your existing photos, screenshots, recordings, and project files—so it already recognizes who you are on day one.",
			},
			discover: {
				num: "02",
				title: "Actively spot what is missing",
				body: "Instead of waiting passively, Yonder checks whether its picture of you is complete and points out missing sources like chat backups, folders, or trip albums.",
			},
			connector: {
				num: "03",
				title: "No built-in integration? AI writes a connector",
				body: "Not locked to a few big-tech APIs. Yonder can write and test a custom local connector on your device for the apps and files you actually use.",
			},
		},
		hubTitle: "Neutral by design, returning your context to you",
		hubBody:
			"Big platforms only read their own walled gardens. Yonder stays neutral across macOS, Windows, iOS, and Android—turning scattered traces into one timeline you own.",
		hubBadge: "Neutral personal context hub",
	},
	spaces: {
		title: "Like a quiet camera crew turning your days into a third-person view",
		lead: "Not a raw log of every photo you took. Yonder filters out noise from a human perspective and renders a portrait and journal you actually enjoy reading—in the view you choose.",
		tabsLabel: "Core experience",
		items: {
			portrait: {
				label: "Third-person journal",
				question: "See yourself clearly from the outside",
				body: "Ordinary models dump raw logs when fed messy photos and chats. Yonder distills what actually mattered to you this week into a readable AI-perspective journal or monthly portrait—every line traceable to its original source.",
				modeJournal: "Daily journal",
				modePortrait: "Monthly portrait",
				journalTitle: "Dec 6 · AI-perspective log",
				journalBody:
					"Spent the morning at an offline founder salon, recorded a 42-minute discussion, and walked away rethinking how personal agents earn trust. Two follow-ups are still open before Friday.",
				journalSource: "3 photos, 1 recording, 12 messages",
				portraitTitle: "Last 30 days · Life & work snapshot",
				portraitBody:
					"Primary focus shifted from broad exploration to converging on a single product wedge. Late-night work peaked around release weeks; offline conversations drove your sharpest breakthroughs.",
				portraitSource: "48 photos, 9 recordings, 14 notes",
				cardAction: "Trace source or edit",
			},
			ai: {
				label: "Personal assistant",
				question: "Talk once, without repeating yourself",
				body: "One calm conversation surface backed by your full context. Discuss ideas, ask everyday questions, or delegate complex tasks to specialized external AIs with the exact background attached.",
				demoTitle: "Yonder · Personal Assistant",
				demoSub: "Grounded in your recent context",
				demoPrompt: "I'm a bit hungry—what should I grab nearby?",
				demoReply:
					"You had heavy Sichuan food last night and stayed up late shipping. Within 10 minutes on foot and around ¥40, the clear-broth noodle shop on the corner or the Cantonese congee place fit best tonight.",
				composerHint: "Ask Yonder anything...",
			},
			tasks: {
				label: "Restrained follow-ups",
				question: "Quiet in the background, never nagging",
				body: "Yonder connects commitments across chats, recordings, and notes. It prepares the next half-step quietly and reminds you once when it actually matters—never chasing if you ignore it.",
				row1Title: "Annotated deck v6 for two investors",
				row1Meta: "Connected from WeChat, photos, and Dec 5 recording",
				row2Title: "Thursday 20:00 calm check-in",
				row2Meta: "Reminds once, stops if you do not reply",
				row3Title: "Weekly life & project recap",
				row3Meta: "Ready every Sunday evening",
			},
		},
	},
	trust: {
		title: "Control stays in your hands",
		lead: "What you see is what your AI sees. Privacy is a hard wall, not fine print.",
		lockTitle: "Try the privacy wall",
		lockOn: "Private — Yonder cannot read this",
		lockOff: "Standard — Yonder uses this to understand you",
		lockBtnOn: "Turn off private",
		lockBtnOff: "Mark as private",
		lockSample: "Keep this round's valuation and cap-table notes strictly between us.",
		pillars: {
			local: {
				title: "Local-first storage & indexing",
				body: "Sensitive originals stay indexed on your own device instead of being forced into the cloud, protected with per-user encryption and privacy tiers.",
			},
			gradual: {
				title: "Gradual authorization",
				body: "Never demands all permissions up front. Every source states plainly what reading it unlocks, and you approve one step at a time.",
			},
			boundary: {
				title: "Restrained, never overstepping",
				body: "Focused on understanding and preparing the next half-step—not reckless auto-execution or endless notifications.",
			},
			neutral: {
				title: "Transparent and portable",
				body: "No platform lock-in. Everything Yonder remembers is visible in plain language—inspect, edit, delete, or export anytime.",
			},
		},
	},
	closing: {
		title: "Bring your context back to yourself",
		lead: "Sign in with the same account to sync across devices.",
		get: "Try early preview",
		platforms: "Supported platforms",
	},
	footer: {
		product: "Product",
		download: "Download",
		legal: "Legal",
		terms: "Terms of service",
		privacy: "Privacy policy",
		company: "Yonder (Wuhan) Technology Co., Ltd.",
		icp: "ICP filing: {{number}}",
		scenes: "Conversations and entries on this page are illustrative scenes.",
	},
};

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : T[K] extends string[] ? string[] : Widen<T[K]> };
export type LandingPageMessages = Widen<typeof landingPageEn>;
