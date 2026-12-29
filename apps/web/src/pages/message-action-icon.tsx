import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import {
	AtSign,
	Bookmark,
	Check,
	CircleCheck,
	Copy,
	createLucideIcon,
	Download,
	Ellipsis,
	ExternalLink,
	History,
	Pause,
	Square,
	ThumbsDown,
	ThumbsUp,
	Trash2,
	UserRound,
} from "lucide-react";
import { ReplyGlyph, ShareGlyph } from "../features/shared/action-glyphs.ts";

const TextSelect = createLucideIcon("TextSelect", [
	["path", { d: "M3 7V3h4m10 0h4v4M3 17v4h4m10 0h4v-4M8 8h8m-4 0v8m-2 0h4", key: "text" }],
]);

const glyphs = {
	open: ExternalLink,
	text: TextSelect,
	copy: Copy,
	quote: ReplyGlyph,
	record: Bookmark,
	forward: ShareGlyph,
	select: CircleCheck,
	more: Ellipsis,
	like: ThumbsUp,
	dislike: ThumbsDown,
	recall: History,
	delete: Trash2,
	download: Download,
	profile: UserRound,
	mention: AtSign,
	pause: Pause,
	stop: Square,
	check: Check,
};

export type MessageActionIconName = keyof typeof glyphs;

export function MessageActionIcon({
	name,
	size = ICON_SIZE.sm,
	className,
}: {
	name: MessageActionIconName;
	size?: number;
	className?: string;
}) {
	const Icon = glyphs[name];
	return (
		<Icon
			size={size}
			strokeWidth={ICON_STROKE.normal}
			aria-hidden="true"
			className={className}
			data-message-action-icon={name}
		/>
	);
}
