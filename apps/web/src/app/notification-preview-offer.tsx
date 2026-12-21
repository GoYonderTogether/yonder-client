import { Button } from "@yonder/ui-components";
import { useData, useNotificationPreferences, useUpdateNotificationPreferences } from "@yonder/ui-data";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useTopNoticeTarget } from "../features/shared/notice.tsx";
import { NOTIFICATION_PREVIEW_ELIGIBLE } from "../lib/notification-permission.ts";

export function NotificationPreviewOffer({ personId }: { personId: string }) {
	const { storage } = useData();
	const key = `notification-preview-offered:${personId}`;
	const [eligible, setEligible] = useState(false);
	const close = useCallback(() => setEligible(false), []);
	useEffect(() => {
		function sent(event: Event) {
			if ((event as CustomEvent).detail === personId && !storage.get(key)) setEligible(true);
		}
		window.addEventListener(NOTIFICATION_PREVIEW_ELIGIBLE, sent);
		return () => window.removeEventListener(NOTIFICATION_PREVIEW_ELIGIBLE, sent);
	}, [key, personId, storage]);
	return eligible ? <Choice storageKey={key} close={close} /> : null;
}

function Choice({ storageKey, close }: { storageKey: string; close: () => void }) {
	const { t } = useTranslation();
	const target = useTopNoticeTarget();
	const { storage } = useData();
	const { data, refetch } = useNotificationPreferences();
	const [freshVersion, setFreshVersion] = useState<number>();
	useEffect(() => {
		let active = true;
		// Another device may have made a choice while these preferences were cached.
		void refetch({ cancelRefetch: false }).then((result) => {
			if (!active) return;
			if (result.isSuccess && result.data.configured === false) setFreshVersion(result.data.version);
			else close();
		});
		return () => {
			active = false;
		};
	}, [refetch, close]);
	const update = useUpdateNotificationPreferences();
	const visible = !!target && data?.configured === false && data.version === freshVersion;
	useEffect(() => {
		if (visible) storage.set(storageKey, "1");
	}, [visible, storageKey, storage]);
	useEffect(() => {
		if (update.isPending) return;
		const timer = window.setTimeout(close, 15000);
		return () => window.clearTimeout(timer);
	}, [close, update.isPending]);
	if (!visible) return null;
	return createPortal(
		<section className="app-notice-surface pointer-events-auto flex-col p-4" aria-label={t("notifications.offerTitle")}>
			<strong className="font-semibold">{t("notifications.offerTitle")}</strong>
			<p className="text-caption text-[var(--color-text-secondary)]">{t("notifications.offerDetail")}</p>
			{update.isError && <span role="alert">{t("notifications.contentFailed")}</span>}
			<div className="flex justify-end gap-2">
				<Button variant="ghost" disabled={update.isPending} onClick={close}>
					{t("notifications.keep")}
				</Button>
				<Button
					variant="primary"
					loading={update.isPending}
					onClick={() => update.mutate({ version: data.version, content: "full" }, { onSuccess: close })}
				>
					{t("notifications.show")}
				</Button>
			</div>
		</section>,
		target,
	);
}
