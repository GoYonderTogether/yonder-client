import { IconButton } from "@yonder/ui-components";
import { CircleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

type RetryProps = { retry: () => void; disabled?: boolean };

export function VoiceRetry(props: RetryProps) {
	return <SendRetry {...props} voice />;
}

export function SendRetry({ retry, disabled, voice }: RetryProps & { voice?: boolean | "transcription" }) {
	const { t } = useTranslation();
	return (
		<IconButton
			className="rounded-full! bg-transparent! enabled:hover:[&_circle]:brightness-90 enabled:active:[&_circle]:brightness-80"
			data-retry-voice={voice ? "" : undefined}
			aria-label={t(
				voice === "transcription" ? "chat.retryVoiceTranscription" : voice ? "chat.retryVoiceSend" : "app.retry",
			)}
			aria-description={voice === "transcription" ? undefined : t("chat.sendFailed")}
			onClick={retry}
			disabled={disabled}
		>
			<CircleAlert
				className="fill-[var(--color-danger)] text-[var(--color-danger-inverse)] [&>circle]:stroke-none"
				size={20}
				aria-hidden
			/>
		</IconButton>
	);
}
