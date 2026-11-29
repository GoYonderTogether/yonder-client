import { formatStorageBytes, type StorageQuota } from "@yonder/api-client";
import { useStorageQuota } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";

export function StorageQuotaNotice({
	ownerId,
	bucket,
	className,
}: {
	ownerId: string;
	bucket: keyof Pick<StorageQuota, "attachments" | "meetings">;
	className: string;
}) {
	const { t, i18n } = useTranslation();
	const quota = useStorageQuota(ownerId, bucket === "meetings");
	const balance = quota.data?.[bucket];
	if (!balance || quota.isError) return null;
	const locale = i18n.resolvedLanguage ?? i18n.language ?? "en";
	const remaining = formatStorageBytes(balance.limitBytes - balance.usedBytes, locale);
	return (
		<p className={className} role="status">
			{bucket === "attachments"
				? t("composerAttachments.storageRemaining", { remaining })
				: t("meetingRecorder.storageRemaining", { remaining, limit: formatStorageBytes(balance.limitBytes, locale) })}
		</p>
	);
}
