import type { SkillSummary } from "@yonder/protocol";

export function skillDisplay(skill: SkillSummary, locale: string) {
	const chinese = locale.startsWith("zh");
	const display = skill.source === "platform" ? skill.display?.[chinese ? "zh" : "en"] : undefined;
	return {
		name: display?.name || (chinese && skill.displayNameZh) || skill.name,
		description: display?.description || skill.description,
	};
}
