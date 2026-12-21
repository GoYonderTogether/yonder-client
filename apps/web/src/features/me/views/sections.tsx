import { Bot, Gauge, Plug, SlidersHorizontal } from "lucide-react";

/**
 * The 「我」 sections, grouped into the five collapsible navigation rows; `about` is a direct row
 * in `MeList`. Adding a setting is one row here and one case in `MeSectionPage`; the list, the
 * routes and the back behaviour follow.
 */
export const ME_GROUPS = [
	{
		id: "account",
		sections: [{ id: "profile", labelKey: "me.editProfile" }, { id: "account" }],
	},
	{
		id: "bot",
		icon: Bot,
		sections: [
			{ id: "bots", labelKey: "bots.myBots" },
			{ id: "models" },
			{ id: "skills" },
			{ id: "channels", labelKey: "channels.title" },
		],
	},
	{
		id: "resources",
		icon: Plug,
		sections: [{ id: "devices" }, { id: "connectors" }],
	},
	{
		id: "general",
		icon: SlidersHorizontal,
		sections: [{ id: "notifications", labelKey: "notifications.title" }, { id: "general" }],
	},
	{
		id: "usage",
		icon: Gauge,
		sections: [{ id: "quota" }, { id: "invite" }],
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
