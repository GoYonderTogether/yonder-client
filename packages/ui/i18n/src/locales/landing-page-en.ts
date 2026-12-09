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
 * Landing page copy, aligned with BP v6 (slides.mjs):
 * hero = p6; the three scenes = p7's first-stage jobs; why = p3–4;
 * spaces = p14; control = p8; path = p18–19.
 * No invented people and no named competitors; conversations and figures are illustrative scenes.
 */
export const landingPageEn = {
	openApp: "Open app",
	downloadOptions: "Download options",
	nav: {
		label: "Page sections",
		why: "Why",
		spaces: "Spaces",
		trust: "Control",
		path: "Path",
		signIn: "Log in",
		download: "Download",
	},
	hero: {
		title: "Your personal context hub",
		lead: "Connect your photos, recordings and chats. Ask AI anything, and it answers with you in mind.",
		compareLabel: "Interactive comparison: same question, two results",
		promptLabel: "You ask once",
		withoutLabel: "An AI that doesn't understand you",
		withLabel: "With Yonder",
		sourcesLabel: "Grounded in",
		scenarios: {
			plan: {
				tab: "Everyday questions",
				prompt: "Which coding plans can I subscribe to with Apple Pay right now?",
				withoutReply:
					"To recommend one, tell me: which plans have you tried, what did you think of them, what is your budget, and which languages do you write?",
				withoutNote: "Every time you ask, you get questioned like a stranger first.",
				withReply:
					"You do most of your work in the terminal, and last month's notes ruled out GUI-only tools. Within your budget of about ¥200 a month, these two Apple Pay plans fit best.",
				withSources: ["AI threads", "Notes", "Docs"],
			},
			review: {
				tab: "Meeting recap",
				prompt: "Recap today's event and flag who is worth talking to again.",
				withoutReply: "Please paste your notes, attendee list, or transcript so I can summarize the event for you.",
				withoutNote: "You took the notes, and you still carry them over by hand.",
				withReply:
					"From your 08:55 agenda photo and 42-minute recording: three key points, each linked back to the original words. Two founders building hardware companions complement your direction—follow-up drafts are ready for your approval.",
				withSources: ["Photos", "Recordings", "Places"],
			},
			follow: {
				tab: "Follow-ups",
				prompt: "What haven't I followed up on this week?",
				withoutReply: "I can't see your chats or recordings. List your to-dos and I'll help you prioritize them.",
				withoutNote: "The promises you made are yours alone to remember.",
				withReply:
					"In Wednesday's chat you promised to send the materials by Friday, and in Thursday's recording you said they had to be done this week. They're drafted. I'll remind you once on Thursday evening and won't chase after that.",
				withSources: ["Chats", "Recordings", "Notes"],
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
		title: "You want AI to understand you, but your context is scattered across platforms",
		lead: "Features can be copied. Understanding a person can't.",
		moments: {
			before: {
				title: "Before you ask, you hesitate",
				body: "How much does it understand about me? How much background do I have to give this time?",
			},
			during: {
				title: "While you ask, you get questioned",
				body: "You wanted to ask one thing, and first you answer a string of follow-ups: history, preferences, standards, budget.",
			},
			after: {
				title: "After it answers, it isn't about you",
				body: "The advice looks complete, yet it knows nothing of your last few days, how you're doing, or the city you live in.",
			},
		},
		hubTitle: "Your history first, then each new day",
		hubBody:
			"Most personal AIs only see what arrives after you connect them: link your email, and they only know the new mail. With your permission, Yonder first organizes the photos, recordings, notes and chats you already have, then quietly keeps up each day—no copying things over by hand.",
		hubBadge: "Your neutral personal context hub",
	},
	spaces: {
		title: "One shared interface for you and your AI",
		lead: "Just tell your main Bot what you want—no pages to learn, no features to hunt for, no settings to manage. Every other screen is for calm reading, and everything has one home.",
		tabsLabel: "Product spaces",
		items: {
			ai: {
				label: "AI",
				question: "I want to talk",
				body: "The place to talk is always there. Your main Bot understands your full context, uses features and coordinates other AIs for you; split out role Bots for work, family or projects, each keeping its own boundary.",
				demoTitle: "Main Bot · Full context",
				demoSub: "Switch role Bots in one tap",
				demoPrompt: "Add the key points from today's pitch recording to the project doc.",
				demoReply:
					"Added the three conclusions from your 14:20 recording and flagged two questions for you to confirm.",
				composerHint: "Say anything to Yonder...",
			},
			memory: {
				label: "Memory",
				question: "Who I am and what I've lived",
				body: "Memory belongs to you, not to any single Bot. Your life timeline is recorded by day and gathered into chapters by month; every entry links back to its original photo, recording or words, and you can see, edit or delete any of it.",
				cardTitle: "Today · Dec 6",
				cardBody:
					"Photographed the morning agenda at 08:55 and recorded the full session. Talked product direction with two developers building local tools afterwards and swapped cards.",
				cardSource: "Grounded in 3 photos · 1 recording · 12 messages",
				cardAction: "Correct or trace source",
			},
			inspire: {
				label: "Sparks",
				question: "What my AI wants to show me",
				body: "A limited set of reads, observations and proposals around what you're focused on. No infinite feed, no fight for your attention—when you reach the bottom, it stops.",
				item1Tag: "Observation",
				item1Text: "Racing the release this week, you went to bed after 2 AM three nights in a row.",
				item2Tag: "Proposal",
				item2Text: "Want me to watch flight prices for next Friday evening and tell you once if they drop?",
				item2Btn: "Add to Tasks",
				endLine: "That's all for today",
			},
			tasks: {
				label: "Tasks",
				question: "What my AI does in the background",
				body: "Scheduled jobs, ongoing watches and one-off requests, all in plain view. Quiet by default; it asks once only when it truly needs your call, and doesn't chase if you don't reply.",
				row1Title: "Morning brief (under 200 words)",
				row1Meta: "Daily 08:00 · Empty when nothing is due",
				row2Title: "Watch for the venue confirmation email",
				row2Meta: "Watching · Checked 10 min ago",
				row3Title: "Sort November expense receipts",
				row3Meta: "1 item over budget, waiting for you",
			},
			people: {
				label: "People",
				question: "My relationships with real people",
				body: "A clean space for people and group chats, where everyone brings their own AI. Tap the top right to switch between reaching them directly and asking their AI—sort things out first without interrupting.",
				personName: "A contact",
				personMode: "Reach them directly",
				botMode: "Their AI · Front desk",
				personMsg: "Great talking today! Free to meet again next Tuesday afternoon?",
				botMsg: "I checked next Tuesday afternoon's openings, and I can pass along your main points first.",
			},
		},
	},
	trust: {
		title: "Control stays in your hands",
		lead: "What you see is what your AI sees—and privacy is the one clear wall between people and AI.",
		lockTitle: "Tap to try the privacy wall",
		lockOn: "Private · Neither side's AI can read this",
		lockOff: "Standard chat · Your AI keeps understanding you from it",
		lockBtnOn: "Turn off private",
		lockBtnOff: "Make this chat private",
		lockSample: "Let's keep this round's valuation and terms between the two of us for now.",
		pillars: {
			gradual: {
				title: "Gradual authorization",
				body: "Never asks for everything at once. Each permission says plainly what reading it lets Yonder do for you, and you decide yourself.",
			},
			privacy: {
				title: "Privacy is the one wall",
				body: "Make a chat private and neither side's AI can read it. Any file in your memory can be set to visible only to you.",
			},
			boundary: {
				title: "Restrained, never overstepping",
				body: "Focused on understanding you and organizing memory, not aggressive automation. It reminds you once when it matters, and leaves a question mark rather than making things up.",
			},
			neutral: {
				title: "Transparent and portable",
				body: "No single-platform lock-in. Everything it remembers about you is in plain view—see, edit, delete or take it with you anytime.",
			},
		},
	},
	path: {
		title: "Understand you. Affordable for everyone. Then the gateway.",
		lead: "Authorizing, chatting, being remembered and background tasks are free. You pay by usage only when that understanding goes to work.",
		steps: {
			understand: {
				num: "01",
				title: "Understand you",
				body: "Go deep on what you already have and what each day adds—starting from photos, recordings, notes and chats, so day one already brings a “how did it know?” moment.",
			},
			afford: {
				num: "02",
				title: "Affordable for everyone",
				body: "Small models built for personal AI, plus on-device models, bring the cost down—and people who know each other naturally form a network.",
			},
			gateway: {
				num: "03",
				title: "Become the gateway",
				body: "Carry its understanding of you across platforms to compare options and get things done—into everyday life, once you approve.",
			},
		},
	},
	closing: {
		title: "Bring your context back to yourself",
		lead: "One account across macOS, Windows, Android, iPhone and the web.",
		get: "Get Yonder",
		signIn: "Log in to your account",
		platforms: "Platforms",
	},
	footer: {
		product: "Product",
		download: "Download",
		web: "Web version",
		signIn: "Log in",
		legal: "Legal",
		terms: "Terms of service",
		privacy: "Privacy policy",
		company: "Yonder (Wuhan) Technology Co., Ltd.",
		icp: "ICP filing: {{number}}",
		scenes: "Conversations and figures on this page are illustrative scenes.",
	},
};

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : T[K] extends string[] ? string[] : Widen<T[K]> };
export type LandingPageMessages = Widen<typeof landingPageEn>;
