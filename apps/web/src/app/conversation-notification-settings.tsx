import { ListGroup, ListSwitch } from "@yonder/ui-components";
import { useSetConversationMuted } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";

export function ConversationNotificationSettings({
	id,
	muted,
	compact,
	title,
	disabled,
	onApplied,
	onBusy,
}: {
	id: string;
	muted: boolean;
	compact?: boolean;
	title?: string;
	disabled?: boolean;
	onApplied?: () => void;
	onBusy?: (value: boolean) => void;
}) {
	const { t } = useTranslation();
	const setMuted = useSetConversationMuted(id);
	const checked = setMuted.isPending ? (setMuted.variables ?? muted) : muted;
	return (
		<ListGroup
			appearance={compact ? "plain" : "card"}
			title={compact ? undefined : (title ?? t("messages.notificationsSection"))}
		>
			<ListSwitch
				title={t("messages.muted")}
				checked={checked}
				busy={setMuted.isPending}
				disabled={disabled ?? false}
				onChange={(value) => {
					onBusy?.(true);
					setMuted.mutate(value, { onSuccess: () => onApplied?.(), onSettled: () => onBusy?.(false) });
				}}
				error={setMuted.isError ? t("messages.muteFailed") : undefined}
			/>
		</ListGroup>
	);
}
