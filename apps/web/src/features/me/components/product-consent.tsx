import { ListGroup, ListSwitch } from "@yonder/ui-components";
import { consentStatus, subscribeConsent, updateConsent } from "@yonder/ui-data/product-events";
import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

export function ProductConsent() {
	const { t } = useTranslation();
	const status = useSyncExternalStore(subscribeConsent, consentStatus);
	const failed = status === "failed" || status === "unavailable";
	const busy = status === "saving" || status === "loading";
	return (
		<ListGroup title={t("common.activityPrivacy")}>
			<ListSwitch
				title={t("common.activityShare")}
				subtitle={t("common.activityHint")}
				checked={status === "on"}
				busy={busy}
				disabled={failed}
				onChange={(enabled) => void updateConsent(enabled)}
			/>
			{failed && (
				<li className="flex flex-col gap-2 p-3">
					<button type="button" onClick={() => void updateConsent()}>
						{t(status === "failed" ? "common.activitySaveError" : "common.activityLoadError")}
					</button>
					<button type="button" onClick={() => void updateConsent(false)}>
						{t("common.activityClear")}
					</button>
				</li>
			)}
		</ListGroup>
	);
}
