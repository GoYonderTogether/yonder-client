import {
	Bell,
	BookOpen,
	Bot,
	Boxes,
	Gauge,
	Gift,
	Laptop,
	Plug,
	RadioTower,
	ShieldCheck,
	SlidersHorizontal,
} from "lucide-react";

/** Settings categories are static headings. About opens directly. */
export const ME_GROUPS = [
	{
		id: "account",
		sections: [
			{ id: "profile", labelKey: "me.editProfile" },
			{ id: "account", icon: ShieldCheck },
		],
	},
	{
		id: "bot",
		sections: [
			{ id: "bots", icon: Bot, labelKey: "bots.myBots" },
			{ id: "models", icon: Boxes },
			{ id: "skills", icon: BookOpen },
			{ id: "channels", icon: RadioTower, labelKey: "channels.title" },
		],
	},
	{
		id: "resources",
		sections: [
			{ id: "devices", icon: Laptop },
			{ id: "connectors", icon: Plug },
		],
	},
	{
		id: "general",
		sections: [
			{ id: "notifications", icon: Bell, labelKey: "notifications.title" },
			{ id: "general", icon: SlidersHorizontal },
		],
	},
	{
		id: "usage",
		sections: [
			{ id: "quota", icon: Gauge },
			{ id: "invite", icon: Gift },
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
