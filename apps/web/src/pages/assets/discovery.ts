import type { SkillSummary } from "@yonder/protocol";
import { updateChatCache } from "@yonder/ui-data";
import type { CompletionBinding } from "../../app/completion/bindings.ts";
import { draftKey, mayFillDraft, type PresetDraft, withPreset } from "../../app/draft-preset.ts";

import type { Distribution } from "./coverage.tsx";

export function discoveryQuestions(stats: Distribution | undefined, hasGrants: boolean, photos: boolean, year: number) {
	if (!stats || (!stats.total && !stats.months.size)) return [];
	// A first message already appears in the heatmap, even before a source is connected.
	if (
		stats.total === 1 &&
		stats.kinds.has("chat") &&
		!hasGrants &&
		![...stats.months.values()].some((m) => m.indexes.length)
	)
		return [];
	const questions: { icon: "year" | "photo" | "detail" | "next"; label: string; phrase: string }[] = [];
	if (stats.months.size > 1) {
		questions.push({
			icon: "year",
			label: `回顾 ${year} 年`,
			phrase: `${year} 年，我在哪件事上变了？给我看前后的原话。`,
		});
		questions.push(
			photos
				? { icon: "photo", label: "我反复去过哪些地方？", phrase: "翻翻相册，哪些地方我隔几个月又去了？给我看看照片。" }
				: { icon: "detail", label: "我在哪件事上改过主意？", phrase: "我在哪件事上改过主意？给我看当时的记录。" },
		);
	} else {
		questions.push(
			photos
				? { icon: "photo", label: "照片里值得记住的片段", phrase: "翻翻照片，有哪个片段值得记住？给我看看原图。" }
				: { icon: "detail", label: "最值得重看的细节", phrase: "帮我找一个最值得重看的细节，附上原件。" },
		);
	}
	questions.push({
		icon: "next",
		label: "明天有什么值得跟进？",
		phrase: "明天有什么值得跟进？核对近况，已完成的略过，只给建议。",
	});
	return questions;
}

type DiscoveryDraft = PresetDraft & { quote?: unknown; unsentVoice?: unknown; bindings?: CompletionBinding[] };
type Skill = Pick<SkillSummary, "enabled" | "id" | "source" | "name" | "displayNameZh">;

// This page is outside the chat frame. Bind the selected platform skill before
// opening the real composer. Raw slash text alone never activates a skill.
export function discoveryDraft(
	current: DiscoveryDraft | undefined,
	phrase: string,
	skills: Skill[],
	zh = true,
): DiscoveryDraft | undefined {
	if (current?.quote || current?.unsentVoice || !mayFillDraft(current?.text, current?.files.length)) return current;
	const skill = skills.find((s) => s.source === "platform" && s.enabled && s.name === "personal-discovery");
	const marker = skill ? `/${(zh && skill.displayNameZh?.trim()) || skill.name}` : "";
	return {
		...withPreset(current, marker ? `${marker} ${phrase}` : phrase),
		bindings: skill
			? [{ kind: "skill", id: skill.id, marker, start: 0, end: marker.length, key: crypto.randomUUID() }]
			: [],
	};
}
export function prepareDiscovery(owner: string, conversation: string, phrase: string, skills: Skill[], zh: boolean) {
	return updateChatCache<DiscoveryDraft>(draftKey(owner, conversation), (current) =>
		discoveryDraft(current, phrase, skills, zh),
	);
}
