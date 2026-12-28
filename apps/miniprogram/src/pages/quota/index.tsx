import { Text, View } from "@tarojs/components";
import type { QuotaLedgerPage, UsagePage } from "@yonder/protocol";
import { useState } from "react";
import { action, Button, Page, Row, State } from "../../components/ui";
import { useResource } from "../../components/use-resource";
import { t } from "../../lib/i18n";
import { api } from "../../lib/runtime";

function ledgerLabel(kind: QuotaLedgerPage["items"][number]["kind"]) {
	switch (kind) {
		case "grant_signup":
		case "grant_invite":
		case "grant_inviter":
		case "grant_monthly":
		case "grant_admin":
			return t("额度发放", "Quota granted");
		case "consume":
			return t("额度使用", "Quota used");
		case "expire":
			return t("额度过期", "Quota expired");
		case "adjust":
			return t("额度调整", "Quota adjusted");
		case "refund":
			return t("额度退回", "Quota refunded");
		default:
			return t("额度变动", "Quota changed");
	}
}

export default function Quota() {
	const { data, loading, error, reload } = useResource(async () => ({
		quota: await api.quota(),
		ledger: await api.quotaLedger(),
		usage: await api.usage(),
	}));
	const [ledger, setLedger] = useState<QuotaLedgerPage>();
	const [usage, setUsage] = useState<UsagePage>();
	const entries = ledger || data?.ledger;
	const calls = usage || data?.usage;
	return (
		<Page title={t("额度与用量", "Quota & usage")}>
			<State
				loading={loading}
				error={error}
				retry={() => {
					setLedger(undefined);
					setUsage(undefined);
					void reload();
				}}
			/>
			{data && (
				<>
					<View className="mini-card">
						<Text className="mini-muted">{t("主额度剩余", "Main quota remaining")}</Text>
						<Text className="mini-title">{Math.round(data.quota.pools.main.remainingPercent)}%</Text>
						<Row
							title={t("后台 / 执行 / 对外", "Background / execution / external")}
							detail={[
								data.quota.pools.background.remainingPercent,
								data.quota.pools.coding.remainingPercent,
								data.quota.pools.external.remainingPercent,
							]
								.map((value) => `${Math.round(value)}%`)
								.join(" / ")}
						/>
					</View>
					<View className="mini-card">
						<Text className="mini-subtitle">{t("额度记录", "Quota ledger")}</Text>
						{entries?.items.map((entry) => (
							<Row key={entry.id} title={ledgerLabel(entry.kind)} detail={new Date(entry.at).toLocaleString()} />
						))}
						{entries?.hasMore && (
							<Button
								secondary
								onClick={() =>
									void action(async () => {
										const next = await api.quotaLedger(entries.nextCursor || undefined);
										setLedger({ ...next, items: [...entries.items, ...next.items] });
									})
								}
							>
								{t("加载更多", "Load more")}
							</Button>
						)}
					</View>
					<View className="mini-card">
						<Text className="mini-subtitle">{t("调用记录", "Call history")}</Text>
						{calls?.items.map((call) => (
							<Row
								key={call.id}
								title={new Date(call.at).toLocaleString()}
								detail={call.ok ? t("成功", "Succeeded") : t("失败", "Failed")}
							/>
						))}
						{calls?.hasMore && (
							<Button
								secondary
								onClick={() =>
									void action(async () => {
										const next = await api.usage(calls.nextCursor || undefined);
										setUsage({ ...next, items: [...calls.items, ...next.items] });
									})
								}
							>
								{t("加载更多", "Load more")}
							</Button>
						)}
					</View>
				</>
			)}
		</Page>
	);
}
