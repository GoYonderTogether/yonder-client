import { Avatar, IconButton } from "@yonder/ui-components";
import { Shuffle } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BotAvatarSheet, type BotAvatarSheetProps } from "./bot-avatar-sheet.tsx";

interface BotAvatarPickerProps extends Omit<BotAvatarSheetProps, "open" | "onClose"> {
	onShuffle?: () => void;
}

export function BotAvatarPicker({ onShuffle, ...props }: BotAvatarPickerProps) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const { name, value, disabled } = props;
	return (
		<div className="flex items-center gap-2">
			<button
				type="button"
				aria-haspopup="dialog"
				aria-expanded={open}
				aria-label={t("bots.editAvatar")}
				disabled={disabled}
				onClick={() => setOpen(true)}
				className="flex items-center gap-3 rounded-[var(--radius-control)] text-body text-[var(--color-text-secondary)] enabled:hover:text-[var(--color-text-primary)]"
			>
				<Avatar name={name} size={48} src={value.avatarUrl} kind="bot" color={value.color || undefined} />
				{t("bots.editAvatar")}
			</button>
			{onShuffle && (
				<IconButton
					size="sm"
					disabled={disabled}
					className="ms-auto"
					aria-label={t("bots.shuffleName")}
					onClick={onShuffle}
				>
					<Shuffle size={16} aria-hidden="true" />
				</IconButton>
			)}
			<BotAvatarSheet {...props} open={open} onClose={() => setOpen(false)} />
		</div>
	);
}
