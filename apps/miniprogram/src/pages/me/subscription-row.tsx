import { useRef, useState } from "react";
import { Row } from "../../components/ui";
import { t } from "../../lib/i18n";
import { type Subscription, subscribeOnce, subscriptionSettings, subscriptionTemplate } from "./subscription";

export function SubscriptionRow() {
	const template = subscriptionTemplate();
	const [status, setStatus] = useState<Subscription>("idle");
	const pending = useRef(false);
	if (!template) return null;
	const run = async (request: typeof subscribeOnce) => {
		if (pending.current) return;
		pending.current = true;
		try {
			setStatus(await request(template));
		} finally {
			pending.current = false;
		}
	};
	const detail = {
		idle: undefined,
		accepted: t("已同意本次订阅，未确认消息送达", "Consent received for one reminder. Delivery is unconfirmed."),
		settings: t("未订阅，可在微信设置中允许后重试", "Not subscribed. Allow in WeChat settings and retry."),
		unavailable: t("此提醒暂不可用", "This reminder is unavailable."),
		failed: t("申请失败，点按重试", "Request failed. Tap to retry."),
	};
	return (
		<>
			<Row
				title={t("订阅一次微信提醒", "Subscribe to one WeChat reminder")}
				detail={detail[status]}
				onClick={status === "accepted" || status === "unavailable" ? undefined : () => void run(subscribeOnce)}
			/>
			{status === "settings" && (
				<Row title={t("打开微信设置", "Open WeChat settings")} onClick={() => void run(subscriptionSettings)} />
			)}
		</>
	);
}
