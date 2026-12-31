import { useQueryClient } from "@tanstack/react-query";
import type { ConnectorInstance } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { keys, useApi } from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export function CustomConnectorDisconnect({ item, onClose }: { item: ConnectorInstance; onClose: () => void }) {
	const api = useApi();
	const client = useQueryClient();
	const { t, i18n } = useTranslation();
	const zh = i18n.language.startsWith("zh");
	const [phase, setPhase] = useState<"idle" | "confirm" | "busy" | "unknown" | "failed">("idle");
	const busy = useRef(false);
	const recheck = phase === "unknown";

	async function disconnect() {
		if (busy.current) return;
		busy.current = true;
		setPhase("busy");
		try {
			// A lost DELETE response is ambiguous. Check this grant before offering another action.
			if (!recheck) await api.deleteConnector(item.id).catch(() => undefined);
			const list = await api.connectors(true, true, true);
			if (list.snapshotUnavailable) throw new Error("snapshot_unavailable");
			if (list.items.some((entry) => entry.id === item.id)) {
				setPhase("failed");
				return;
			}
			await Promise.all(
				[keys.connectors.list(), keys.watches()].map((queryKey) => client.invalidateQueries({ queryKey })),
			);
			onClose();
		} catch {
			setPhase("unknown");
		} finally {
			busy.current = false;
		}
	}
	const effect = zh
		? "断开后，助理将失去这台设备上此连接器的访问权限。下次使用需要重新授权。"
		: "Your assistant will lose access to this connector on this device. To use it again, grant access again.";
	return (
		<>
			<Button variant="danger" onClick={() => setPhase("confirm")}>
				{t("connectors.disconnect")}
			</Button>
			<ConfirmDialog
				open={phase !== "idle"}
				title={t("connectors.disconnect")}
				body={
					<>
						<strong>
							{item.name} · {item.deviceName}
						</strong>
						<br />
						{effect}
					</>
				}
				confirmLabel={t(recheck ? "app.retry" : "connectors.disconnect")}
				cancelLabel={t("app.cancel")}
				closeLabel={t("app.close")}
				busy={phase === "busy"}
				error={
					recheck
						? zh
							? "还不能确认是否已断开。重试仅核对连接状态。"
							: "Could not confirm disconnection. Retry only checks the connection."
						: phase === "failed"
							? t("connectors.disconnectFailed")
							: null
				}
				onConfirm={() => void disconnect()}
				onCancel={() => setPhase("idle")}
			/>
		</>
	);
}
