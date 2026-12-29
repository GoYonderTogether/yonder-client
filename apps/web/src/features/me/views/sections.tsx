import { botBubblePath, botFacePaths } from "@yonder/chat-model";
import { ICON_STROKE } from "@yonder/ui-tokens";
import {
	Bell,
	BookOpen,
	createLucideIcon,
	Laptop,
	Layers2,
	Link2,
	Mail,
	Settings2,
	ShieldCheck,
	UserRoundPlus,
} from "lucide-react";

// Match the unselected tab portrait. Leave room for the outer half of the stroke.
const scale = (0.75 * 24) / 64;
const portrait = `translate(12 12) scale(${scale}) translate(-32.5 -32)`;
const eyes = botFacePaths(1);
const BotOutline = createLucideIcon("BotOutline", [
	["path", { key: "bubble", d: botBubblePath, transform: portrait, strokeWidth: ICON_STROKE.normal / scale }],
	[
		"path",
		{
			key: "eyes",
			d: eyes.left + eyes.right,
			transform: `${portrait} translate(32 32) scale(1.08) translate(-32 -32) ${eyes.transform}`,
			stroke: "none",
			fill: "currentColor",
		},
	],
]);

/** Settings categories are static headings. About opens directly. */
export const ME_GROUPS = [
	{
		id: "account",
		sections: [
			{ id: "profile", labelKey: "me.editProfile" },
			{ id: "account", icon: ShieldCheck },
			{ id: "invite", icon: UserRoundPlus },
			{ id: "quota" },
		],
	},
	{
		id: "bot",
		sections: [
			{ id: "bots", icon: BotOutline, labelKey: "bots.myBots" },
			{ id: "models", icon: Layers2 },
			{ id: "skills", icon: BookOpen },
			{ id: "channels", icon: Mail, labelKey: "channels.title" },
		],
	},
	{
		id: "resources",
		sections: [
			{ id: "devices", icon: Laptop },
			{ id: "connectors", icon: Link2 },
		],
	},
	{
		id: "general",
		sections: [
			{ id: "notifications", icon: Bell, labelKey: "notifications.title" },
			{ id: "general", icon: Settings2 },
		],
	},
] as const;

export type MeSectionId = (typeof ME_GROUPS)[number]["sections"][number]["id"] | "about";

/**
 * Where a section's row label comes from. Most sections live in the account table; one whose
 * wording belongs to its own feature (the Bot list) names its key here instead of the list
 * hard-coding an id.
 */
export function sectionLabelKey(section: { id: string; labelKey?: string }): string {
	return section.labelKey ?? `me.sections.${section.id}`;
}

export const ME_SECTION_IDS: readonly MeSectionId[] = [
	...ME_GROUPS.flatMap((group) => group.sections.map((section) => section.id)),
	"about",
];

export function isMeSection(value: string | undefined): value is MeSectionId {
	return value !== undefined && (ME_SECTION_IDS as readonly string[]).includes(value);
}
