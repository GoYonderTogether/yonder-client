import { IconButton } from "@yonder/ui-components";
import { CircleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

export function VoiceRetry({ retry, disabled }: { retry: () => void; disabled?: boolean }) {
	const { t } = useTranslation();
	return (
		<IconButton data-retry-voice="" aria-label={t("chat.retryVoiceSend")} onClick={retry} disabled={disabled}>
			<CircleAlert className="fill-[var(--color-danger)] text-[var(--color-on-media)]" size={20} aria-hidden />
		</IconButton>
	);
}
