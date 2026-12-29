import type { LegalDocument } from "./types.ts";

export const enPrivacy: LegalDocument = {
	title: "Privacy Policy",
	version: "1.3",
	effectiveDate: "2026-12-23",
	intro: [
		"The Chinese version is authoritative.",
		"未至之境（武汉）科技有限公司 (Weizhizhijing (Wuhan) Technology Co., Ltd., “we”) operates Yonder at https://yonder.zethai.cn. This policy explains how we handle personal information and your rights when you use Yonder and its AI assistant (Bot) in mainland China.",
		"For features involving system permissions, sensitive personal information, disclosure to another processor or transfers outside mainland China, we give separate notice in the feature and obtain consent or separate consent as required by law.",
	],
	sections: [
		{
			heading: "Information we process",
			paragraphs: [
				"**Account and profile**. We use your phone number, SMS code or password to verify your identity for registration, sign-in and password resets. For WeChat mini program sign-in, we store your mini program ID to recognize your account. You can set a display name, avatar, public number and bio.",
				"**Device and usage information**. We record device type, name and sign-in time to manage sessions. For SMS code requests and password sign-ins, we use your IP address and store its hash for security. To improve Yonder, we count how often certain features are used. These totals contain no account or device identifiers, message content or recordings.",
				"**Conversations and memory**. We process messages, images, files and voice to display chats and generate replies. Your Bot saves lasting details as memory. You can view, edit, publish or delete your memory anytime.",
				"**Recordings**. We transcribe and summarize recordings. We save transcripts and summaries in your account. See “Storage, retention and transfers abroad” below for how long we keep recordings, meeting photos and videos.",
				"**Quota and social features**. We track quota grants, invite rewards and usage to calculate your balance. We also process friend requests and visits. Anyone opening your invite link sees your display name and avatar.",
			],
		},
		{
			heading: "System permissions and connectors",
			paragraphs: [
				"We request access when needed. The microphone enables voice input and recording, the camera scans codes or takes meeting photos, and notifications alert you to messages. Revoking permission in system settings may disable the feature.",
				"**Device files**. Your Bot can read, organize or change files within the scope you authorize on a device. We may send relevant file content to the model providers below to handle your requests.",
				"**Apple connectors**. When you connect Calendar, Photos, Notes, Voice Memos or other supported Apple sources, your Bot may automatically read and import authorized content for setup, updates and your requests.",
				"System permissions and connector access are separate. Disconnecting a source in Yonder stops future access through that connector. Disconnecting a source does not automatically delete imported content.",
			],
		},
		{
			heading: "AI and model providers",
			paragraphs: [
				"**What we send**. The features below require us to send model providers the messages, attachments, conversation context, relevant memory, authorized file content or audio needed for your request. This may include personal information about you or others. If you disagree, do not use these features.",
				"**Providers**. DeepSeek handles chats, tasks, memory organization, web search and voice input. SiliconFlow transcribes meetings and distinguishes speakers. Alibaba Cloud Model Studio (DashScope) recognizes real-time speech. We choose providers by feature and availability within these limits.",
				"We require providers acting on our behalf to process information only for the agreed purpose, protect it and delete or return it as agreed when the service ends.",
				"**We will not use your identifiable conversations, memory, attachments, recordings or file content to train foundation models offered to the public.** We may lawfully analyze anonymized data that no longer qualifies as personal information for security, reliability and service quality.",
				"**Your own provider**. Your chosen model handles only conversations you start, never visitor chats. The key is stored encrypted. We send content on your instructions. You are responsible for understanding the provider’s terms and data practices and paying its fees. Choosing an overseas provider sends relevant content abroad.",
				"**Processing locations and changes**. Our platform providers process content in mainland China. We do not choose overseas providers for you. Before adding providers or materially changing the information sent, purpose or processing location, we will notify you and renew consent where required. Before using an overseas location, we will notify you separately and obtain separate consent as required by law.",
			],
		},
		{
			heading: "Who can see your content",
			paragraphs: [
				"**Memory**. Your Bot uses conversations and memory to reply to you. You can mark memory private, public or confidential. Only you can see confidential memory. Your Bot cannot read it.",
				"**Your card and visitors**. You control whether others can search for your card, see it in Yonder or open a public link. It shows your display name, avatar, public number and bio.",
				"If you enable your card and visitor chats, visitors can chat with your Bot and see its replies. It uses only content you marked public to answer visitors. **Bot owners can see visitor conversations, including messages you send to someone else’s Bot.**",
				"**Groups and channels**. Group members and Bots in the group can see group messages. When you connect Feishu, WeChat or similar services, we process messages you and others send your Bot there and return replies through that channel. Each platform independently processes messages under its own rules.",
			],
		},
		{
			heading: "Other service providers",
			paragraphs: [
				"**Cloud services and SMS**. Alibaba Cloud hosts our servers and files. Tencent Cloud SMS processes the information needed to send verification codes.",
				"**Notifications**. When you enable notifications, we store your device’s push identifier. Apple or Google push services process that identifier, generic alerts and conversation and message IDs. Push notifications exclude message text. Turning notifications off stops these transfers.",
				"Except as described above or required by law, we do not sell personal information or provide it to advertising networks.",
			],
		},
		{
			heading: "Cookies and local storage",
			paragraphs: [
				"The website stores session credentials in cookies and your theme, language and invite code in local storage. The app may keep credentials in secure device storage. Clearing cookies or local data may require signing in or setting preferences again.",
			],
		},
		{
			heading: "Storage, retention and transfers abroad",
			paragraphs: [
				"Under Chinese law, we store personal information collected and generated in mainland China on Alibaba Cloud servers in Hangzhou for the shortest time needed for its purpose. We keep network logs for at least 6 months as required by law.",
				"**Cloud media retention**. Running out of space, downgrading or letting a membership expire does not delete files, recordings, meeting photos or videos already in long-term storage. We keep new over-limit attachments, recordings and related media in the cloud for 7 days. Restore enough space before expiry to keep them. Otherwise we remove the temporary copies at expiry. We delay removal while recordings are being processed or can still be recovered after a failure. Cleanup does not delete message text, transcripts, summaries or originals on your device. See the Terms of Service for other temporary copies.",
				"**Deleting content**. You can delete memory, recordings, files and other content yourself or ask your Bot, which requests confirmation before each deletion. Deleted content disappears from your account immediately and from our servers within 7 days. See “Your rights” for account closure.",
				"**Transfers abroad**. Before transferring personal information abroad, we will identify the recipient, explain the purpose and how to exercise your rights, obtain separate consent and complete any required assessment or filing.",
			],
		},
		{
			heading: "Security",
			paragraphs: [
				"We encrypt data in transit and limit internal access to what is necessary. No online service is completely secure. Protect your codes and password.",
				"If personal information is or may be leaked, altered or lost, we will act immediately to remedy it, report to the competent authority as required by law and notify affected users.",
			],
		},
		{
			heading: "Your rights",
			paragraphs: [
				"You can edit your profile, manage memory and sign out devices in the app. Contact us to access, copy, correct, supplement or delete personal information, request an explanation of our processing rules, restrict or refuse specific processing, withdraw consent or request account closure.",
				"Withdrawing consent may affect the feature but does not affect prior processing based on that consent.",
				"**Closing your account**. Request closure under Me › Account and security. Signing in during the 7-day cooling-off period cancels the request. After that period, you cannot sign in and others cannot find you or view your page.",
				"**We retain your account data after closure** but show it to no one unless required by law. We still remove previously deleted content within the period stated above.",
				"If you believe we infringed your rights, you can complain to us or the competent authority.",
			],
		},
		{
			heading: "Minors",
			paragraphs: [
				"**You must be at least 18 to use Yonder.** We do not knowingly collect minors’ personal information. If we do so by mistake, we will stop the relevant service and delete or anonymize the information as required by law. Guardians can contact us about suspected processing of a minor’s information. We will handle it as required by law.",
			],
		},
		{
			heading: "Policy changes",
			paragraphs: [
				"We announce changes in Yonder with the version and effective date. For material changes to purposes, methods, information types, recipients or your rights, we will give advance notice and obtain renewed consent where required by law.",
			],
		},
		{
			heading: "Contact us",
			paragraphs: [
				"For personal information requests or complaints, contact Wu Bingqi at 186 8073 6501. We will reply within 15 working days.",
			],
		},
	],
};
