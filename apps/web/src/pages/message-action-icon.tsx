import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import {
	AtSign,
	Check,
	CircleCheck,
	Copy,
	Download,
	Ellipsis,
	ExternalLink,
	Forward,
	ListCollapse,
	MessageSquareQuote,
	Pause,
	Square,
	TextSelect,
	ThumbsDown,
	ThumbsUp,
	Trash2,
	Undo2,
	UserRound,
} from "lucide-react";

const glyphs = {
	open: ExternalLink,
	text: TextSelect,
	brief: ListCollapse,
	copy: Copy,
	quote: MessageSquareQuote,
	forward: Forward,
	select: CircleCheck,
	more: Ellipsis,
	like: ThumbsUp,
	dislike: ThumbsDown,
	recall: Undo2,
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
