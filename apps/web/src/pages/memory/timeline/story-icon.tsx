import { tintFor } from "@yonder/chat-model";
import { Camera, CodeXml, Compass, HeartPulse, Lightbulb, type LucideIcon, Wallet } from "lucide-react";

// Only the story's own name chooses its appearance. Membership always comes from explicit tags.
export function storyVisual(name: string): { Icon: LucideIcon; color: string } {
	const label = name.normalize("NFKC").trim().toLowerCase();
	if (/融资|募资|筹资|投资|财务|理财|\b(?:fundraising|funding|finance|finances|investing|investment)\b/u.test(label))
		return { Icon: Wallet, color: "color-mix(in srgb, var(--color-memory-chat) 54%, var(--color-success))" };
	if (/成长|学习|进修|技能|\b(?:growth|learning|education|personal development)\b/u.test(label))
		return { Icon: Lightbulb, color: "color-mix(in srgb, var(--color-bot-star) 70%, var(--color-warning))" };
	if (/研发|产品|开发|编程|技术|\b(?:r&d|engineering|development|coding|product|software)\b/u.test(label))
		return { Icon: CodeXml, color: "color-mix(in srgb, var(--color-accent) 64%, var(--color-memory-ai))" };
	if (/恋爱|爱情|感情|情感|伴侣|婚姻|\b(?:love|dating|romance|relationships?|marriage)\b/u.test(label))
		return { Icon: HeartPulse, color: "var(--color-memory-voice)" };
	if (/生活|日常|旅行|摄影|\b(?:life|lifestyle|travel|photography)\b/u.test(label))
		return { Icon: Camera, color: "color-mix(in srgb, var(--color-danger) 72%, var(--color-memory-photo-bg))" };
	return { Icon: Compass, color: tintFor(label).foreground };
}
