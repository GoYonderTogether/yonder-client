import { usePerson, useStorageQuota } from "@yonder/ui-data";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";
import { useChatQuotaNavigation } from "../features/me/index.ts";
import { useScopedNotice } from "../features/shared/notice.tsx";

// Share one observer across chat, recordings and membership changes. Announce the
// earliest deadline once per account, not once per file or recording segment.
export function StorageRetentionNotice() {
	const inWallet = useLocation().pathname.startsWith("/me/quota");
	const owner = usePerson()?.id;
	const storage = useStorageQuota();
	const retention = storage.data?.retention;
	const notice = useScopedNotice("storage-retention");
	const { t } = useTranslation();
	const open = useChatQuotaNavigation();
	const announced = useRef<string | null>(null);
	useEffect(() => {
		if (inWallet) notice.dismiss("temporary");
		if (storage.isError || !storage.isFetchedAfterMount) return;
		if (!owner || !retention?.temporaryBytes) {
			if (announced.current) notice.dismiss("temporary");
			announced.current = null;
			return;
		}
		const token = JSON.stringify([owner, retention.nextExpiry]);
		if (announced.current === token) return;
		announced.current = token;
		if (inWallet) return;
		notice.show({
			key: "temporary",
			tone: "warning",
			text: t("me.quota.membership.temporaryNotice", { days: retention.days }),
			action: { label: t("chat.manageStorage"), run: () => open("/me/quota/storage") },
		});
	}, [inWallet, owner, retention, storage.isError, storage.isFetchedAfterMount, notice, open, t]);
	return null;
}
