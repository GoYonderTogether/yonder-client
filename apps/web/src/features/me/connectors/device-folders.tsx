import type { ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { useConnectorActions } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Folder } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { LocalFilesAdapter } from "./local-files-adapter.ts";

export function DeviceFolders({
	device,
	instances,
	localFiles,
	snapshotUnavailable = false,
}: {
	device: DeviceSummary;
	instances: readonly ConnectorInstance[];
	localFiles?: LocalFilesAdapter | undefined;
	snapshotUnavailable?: boolean | undefined;
}) {
	const { t, i18n } = useTranslation();
	const actions = useConnectorActions();
	const [busy, setBusy] = useState<string>();
	const [failed, setFailed] = useState<string>();
	const files = instances.filter((item) => item.deviceId === device.id && item.connectorId === "local-files");
	const folders = files.filter((item) => item.scope === "folder");
	if (!folders.length) return null;
	const date = new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: "medium", timeStyle: "short" });
	const rows = folders.map((folder) => {
		const name = folder.name.trim();
		if (
			name &&
			!/^files$/i.test(name) &&
			!/[\\/]/.test(name) &&
			name !== device.name &&
			folders.filter((item) => item.name.trim() === name).length === 1
		)
			return { folder, title: name, time: null };
		const created = Date.parse(folder.createdAt);
		return {
			folder,
			title: t("connectors.selectedFolder"),
			time: Number.isFinite(created) ? date.format(created) : null,
		};
	});

	async function revoke(folder: ConnectorInstance) {
		if (snapshotUnavailable || busy) return;
		setBusy(folder.id);
		setFailed(undefined);
		try {
			const results = await Promise.allSettled([
				actions.remove.mutateAsync(folder.id),
				device.current && localFiles ? localFiles.revoke(folder.id, folder.connectorId) : Promise.resolve(),
			]);
			if (results.some((result) => result.status === "rejected")) setFailed(folder.id);
		} finally {
			setBusy(undefined);
		}
	}
	return (
		<>
			{!files.some((item) => item.scope === "device") && (
				<li className="px-[var(--spacing-4)] py-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
					{t("connectors.legacyScope")}
				</li>
			)}
			{rows.map(({ folder, title, time }, index) => {
				const duplicate = rows.some((row) => row.folder.id !== folder.id && row.title === title && row.time === time);
				const label = duplicate ? `${title} (${index + 1})` : title;
				const name = time ? `${label} · ${time}` : label;
				return (
					<li
						key={folder.id}
						className="flex items-center gap-[var(--spacing-3)] px-[var(--spacing-4)] py-[var(--spacing-2)]"
					>
						<Folder aria-hidden size={ICON_SIZE.md} className="shrink-0 text-[var(--color-text-tertiary)]" />
						<div className="min-w-0 flex-1">
							<div className="break-words text-body">{label}</div>
							<div className="text-caption text-[var(--color-text-secondary)]">
								{time ?? t("connectors.requestFolderReceipt")}
								{!snapshotUnavailable && device.status === "online" && folder.status === "offline"
									? ` · ${t("connectors.sheet.waitingAuth")}`
									: null}
							</div>
							{failed === folder.id && (
								<div role="alert" className="text-caption text-[var(--color-danger)]">
									{t("connectors.disconnectFailed")}
								</div>
							)}
						</div>
						<Button
							size="sm"
							disabled={snapshotUnavailable || !!busy}
							loading={busy === folder.id}
							aria-label={t("connectors.revokeFolderNamed", { name })}
							onClick={() => void revoke(folder)}
						>
							{t("connectors.revokeFolder")}
						</Button>
					</li>
				);
			})}
		</>
	);
}
