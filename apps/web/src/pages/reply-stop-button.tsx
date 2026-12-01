import { ICON_SIZE } from "@yonder/ui-tokens";
import { Square } from "lucide-react";
import { useTranslation } from "react-i18next";

export function ReplyStopButton({ onStop }: { onStop: () => void }) {
	const { t } = useTranslation();
	return (
		<button
			type="button"
			aria-label={t("botStatus.stopReply")}
			title={t("botStatus.stopReply")}
			onClick={onStop}
			className="inline-flex size-[var(--control-sm)] shrink-0 items-center justify-center rounded-full bg-[var(--color-accent-subtle)] text-[var(--color-avatar-1-fg)] [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
		>
			<Square size={ICON_SIZE.sm} fill="currentColor" aria-hidden />
		</button>
	);
}
