export const connectDeviceDownloadEn = {
	deviceGuide: "Install Yonder on the device you want to connect and sign in to the same account.",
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
	allDownloads: "All downloads",
	backHome: "Yonder home",
	choosePlatform: "Wrong platform? Choose manually",
	copyLink: "Copy link",
	copied: "Copied",
	copyFailed: "Could not copy",
	downloadFor: "Download for {{platform}}",
	inApp: "In {{app}}, tap ··· and choose Open in browser.",
	macRequirement: "Apple silicon",
	macNote: "If macOS blocks the app, right-click it and choose Open.",
	unavailable: "Not available",
	useWeb: "Use web version",
	version: "Version {{version}}",
	windowsRequirement: "64-bit Windows 10+",
	windowsNote: "If SmartScreen appears, choose More info → Run anyway.",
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
 * Landing page copy: timeline-first personal context hub, proactive connectors, and local-first trust.
 * No invented people; conversations and entries are illustrative scenes.
 */
export const landingPageEn = {
	openApp: "Open app",
	downloadOptions: "Download options",
	nav: {
		label: "Page sections",
		why: "Timeline",
		connectors: "Auto-organize",
		spaces: "Follow-ups",
		trust: "Local & Private",
		signIn: "Log in",
		download: "Download",
	},
	rail: {
		ai: "AI",
		memory: "Memory",
		ideas: "Ideas",
		tasks: "Tasks",
		me: "Me",
		settings: "Settings",
	},
	hero: {
		title: "Remember every day you lived",
		lead: "With your permission, Yonder turns your scattered photos, recordings, chats, and files into one personal timeline—so your AI already knows the full story before you ask.",
		compareLabel: "Interactive Yonder desktop timeline and mobile preview",
		assistantName: "Yonder",
		assistantStatus: "Synced across Mac & iPhone",
		modeYonder: "With Yonder",
		modePlain: "Ordinary AI",
		sourcesLabel: "From your",
		composerHint: "Ask Yonder anything...",
		docAttachment: "BP_v6_annotated.pdf",
		docMeta: "Slide 7 notes ready · 2.4 MB",
		timelineHeading: "Today · Dec 6",
		timelineSub: "3 moments woven automatically from your devices",
		timelineEntries: [
			{
				sky: "dawn",
				time: "10:42 · Morning",
				title: "Founder salon whiteboard & 42-min roundtable",
				summary:
					"Captured 3 whiteboard photos and a 42-minute recording. Your thinking shifted from task automation to understanding the person first.",
				trace: "3 photos · 42:18 audio",
			},
			{
				sky: "day",
				time: "15:20 · Afternoon",
				title: "Two investors asked for the updated deck in WeChat",
				summary:
					"Linked back to your Dec 5 voice note promising Friday delivery. Annotated slide 7 with Q4 retention numbers for review.",
				trace: "WeChat · BP_v6_annotated.pdf",
			},
			{
				sky: "dusk",
				time: "19:40 · Evening",
				title: "Evening wrap-up ready · 1 calm reminder queued",
				summary:
					"Everything from today is organized into one readable journal entry, with a single check-in scheduled for Thursday 20:00.",
				trace: "Daily journal · Thu 20:00",
			},
		],
		phoneSkyLabel: "Evening wrap-up · Dec 6",
		phoneTitle: "3 things settled today",
		phoneBody:
			"42 min founder salon recorded, BP v6 annotated for two investors, and one calm reminder queued for Thu 20:00.",
		phoneAudioTitle: "Salon roundtable",
		phoneAudioDuration: "42:18",
		ideasHeading: "Captured ideas",
		ideasSub: "Pulled quietly from voice notes & chats",
		ideasItems: [
			{
				title: "Let AI understand the person before running tasks",
				meta: "From Dec 6 salon recording · 28:14",
			},
			{
				title: "Keep Wuhan core team; monthly Shenzhen/Beijing trips",
				meta: "From Nov 29 evening note",
			},
			{
				title: "Pour-over kettle gift shortlist (under ¥300)",
				meta: "From WeChat chat · last month",
			},
		],
		scenarios: {
			think: {
				tab: "Big decision",
				time: "Today 10:18",
				prompt: "Is it actually worth moving the team to a tier-1 city right now?",
				withReply:
					"Your core engineers are already in Wuhan, and your last two weeks of notes keep pointing to senior hiring as the real bottleneck, not office location. Moving the whole base now raises burn without fixing that—keeping Wuhan and flying to Beijing or Shenzhen once a month fits better.",
				withSources: ["2 weeks of notes", "AI threads", "Places"],
				withoutReply: "Sure. Which city are you in, what does your team do, and what is your current runway?",
				withoutNote: "Same model, textbook reply—because it knows nothing about you.",
			},
			gift: {
				tab: "Weekend gift",
				time: "Today 14:05",
				prompt: "Help me pick a birthday gift for my friend this weekend.",
				withReply:
					"In last month's WeChat chat they mentioned wanting a pour-over kettle, and they just moved into a new apartment. Within your usual ¥300 range, these three are practical and easy to order today.",
				withSources: ["WeChat chat", "Recent photos", "Notes"],
				withoutReply: "Sure. What are their hobbies, age, and style, and what budget do you have in mind?",
				withoutNote: "A quick question turns into a five-minute interview.",
			},
			follow: {
				tab: "Don't drop the ball",
				time: "Today 19:42",
				prompt: "Is there anything important I am about to forget this week?",
				withReply:
					"Two investors are still waiting on the updated deck in WeChat. Your photos show you were tied up at an offline event for two days, and your Dec 5 recording said you wanted it out by Friday. I annotated the draft and set one reminder for Thursday 20:00.",
				withSources: ["WeChat", "Event photos", "Dec 5 recording"],
				withoutReply:
					"I cannot see your chats, photos, or recordings. Paste your to-do list here and I will help sort it.",
				withoutNote: "Promises scattered across apps stay invisible until it is too late.",
			},
		},
	},
	why: {
		title: "Your days are scattered across a dozen apps—so ordinary AI misses the point",
		lead: "Every time you switch models or ask for advice, you have to dig up files and re-explain your life. Yonder weaves your photos, recordings, chats, and notes into a readable timeline—with every sentence linked back to the original.",
		modeJournal: "Daily journal",
		modePortrait: "30-day portrait",
		traceLabel: "Original trace",
		audioPlay: "Play quote",
		audioPause: "Pause",
		audioTitle: "Dec 6 · Founder salon recording",
		audioQuote: "“Context beats another prompt—let AI understand the person first.”",
		journal: {
			date: "Dec 6 · Evening",
			body: "Spent the morning at an offline founder salon and recorded a 42-minute roundtable. Looking across your notes this week, your focus clearly shifted from making AI run tasks to making AI genuinely understand a person first. Two builders with overlapping problems are worth a follow-up before Friday.",
			sources: [
				{ label: "3 photos", detail: "Salon whiteboard & venue badge captured at 10:42" },
				{ label: "42 min recording", detail: "Roundtable quote at 28:14: “context beats another prompt”" },
				{ label: "12 messages", detail: "Follow-up chat with two founders after the session" },
			],
		},
		portrait: {
			date: "Last 30 days · Portrait",
			body: "Your energy converged on narrowing product direction and shipping demos. Late nights clustered around release weeks, while your sharpest product decisions consistently followed in-person conversations rather than solo desk time.",
			sources: [
				{ label: "48 photos", detail: "Whiteboard sketches, city walks, and offline meetups" },
				{ label: "9 recordings", detail: "6 user calls and 3 post-event voice reflections" },
				{ label: "14 notes", detail: "Product direction memos across two release cycles" },
			],
		},
	},
	connectors: {
		title: "Skip manual setup—Yonder spots missing sources and builds connectors for you",
		lead: "After downloading, you do not have to write rules or maintain a pile of plugins. When a conversation is missing context, Yonder suggests what to connect and can write a dedicated connector on the spot—organizing everything quietly once you approve.",
		cardBadge: "Proactive suggestion",
		cardTitle: "Missing context detected for this week's project",
		cardBody:
			"You discussed the v6 release in WeChat and Feishu, while your meeting recordings and local notes are still unconnected. Want me to build a local connector and pull them into this week's timeline?",
		stepDetect: "Gap found",
		stepBuild: "Dedicated connector ready",
		stepSync: "Timeline updated locally",
		approveBtn: "Approve & connect locally",
		approvedBtn: "Connected · 2 sources synced locally",
		sourceVoice: "Apple Voice Memos · 3 recordings this week",
		sourceNotes: "Local Markdown Notes · /Projects/v6-notes",
	},
	spaces: {
		title: "With your full backstory in hand, the next half-step is already prepared",
		lead: "Anyone can automate clicks and drafts. What matters is knowing what you promised, what you actually care about, and where you are stuck. Yonder prepares drafts along your timeline and nudges you once when you need to decide.",
		streamTitle: "Background queue",
		streamSub: "Quietly prepared · never nags",
		detailTitle: "Prepared artifact",
		confirmBtn: "Confirm Thu 20:00 nudge",
		confirmedBtn: "Confirmed · nudges once",
		rows: {
			deck: {
				status: "Ready for review",
				title: "Annotated deck v6 for two investors",
				meta: "From WeChat messages & Dec 5 voice note",
				docName: "BP_v6_annotated.pdf",
				docTag: "Slide 7 · Q4 retention",
				preview:
					"Added Q4 retention notes on slide 7 and flagged the two numbers you asked to double-check before sending.",
			},
			reminder: {
				status: "Scheduled once",
				title: "Thursday 20:00 calm check-in",
				meta: "Reminds once; stops if you do not reply",
				docName: "One-time reminder rule",
				docTag: "Zero repeat pings",
				preview: "If you have not sent the deck by Thursday evening, Yonder sends one quiet card—no repeated pings.",
			},
			recap: {
				status: "Every Sunday",
				title: "Weekly life & project recap",
				meta: "Switch reading view or pause anytime",
				docName: "Week 49 · Sunday Recap.md",
				docTag: "2-min read",
				preview: "Pulls together this week's recordings, photos, and open threads into a two-minute Sunday read.",
			},
		},
	},
	trust: {
		title: "Your memories stay on your device, never locked inside a single platform",
		lead: "AI models rotate every few months—your personal history should stay in local files you own. Flip one switch to wall off private conversations, and inspect, edit, or export everything in plain language anytime.",
		sourcesHeading: "Local-first storage · connect only what you choose",
		lockOn: "Private wall on · Yonder cannot read this",
		lockOff: "Visible · Yonder uses this to understand you",
		lockSwitchLabel: "Private wall",
		lockSample: "Keep this round's valuation and cap-table notes strictly between us.",
		pillars: {
			local: {
				title: "Local-first files",
				body: "Sensitive originals stay stored and indexed on your own device first, protected with per-user encryption.",
			},
			gradual: {
				title: "Step-by-step permission",
				body: "Every source explains plainly what reading it unlocks, and you approve each one separately.",
			},
			boundary: {
				title: "Restrained by default",
				body: "Prepares the next half-step without reckless auto-sending. Leaves a question mark when unsure instead of guessing.",
			},
			neutral: {
				title: "Model-neutral & portable",
				body: "Everything Yonder remembers is written in plain language—view, edit, delete, or take your context anywhere.",
			},
		},
	},
	closing: {
		title: "Bring your scattered days back to one personal AI",
		lead: "One account across macOS, Windows, Android, iPhone, and the web. Currently in early preview.",
		get: "Download for your device",
		signIn: "Log in",
		platforms: "Supported platforms",
	},
	footer: {
		product: "Product",
		download: "Download",
		web: "Web preview",
		signIn: "Log in",
		legal: "Legal",
		terms: "Terms of service",
		privacy: "Privacy policy",
		company: "Yonder (Wuhan) Technology Co., Ltd.",
		icp: "ICP filing: {{number}}",
		scenes: "Conversations and journal entries on this page are illustrative scenes.",
	},
};

type Widen<T> = {
	[K in keyof T]: T[K] extends string
		? string
		: T[K] extends string[]
			? string[]
			: T[K] extends Array<infer U>
				? Array<Widen<U>>
				: Widen<T[K]>;
};
export type LandingPageMessages = Widen<typeof landingPageEn>;
