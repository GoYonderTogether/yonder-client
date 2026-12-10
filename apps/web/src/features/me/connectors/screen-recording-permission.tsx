import { ListRow, ListValue } from "@yonder/ui-components";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ScreenRecordingAccess } from "./local-files-adapter.ts";

export function ScreenRecordingPermission({ access }: { access: ScreenRecordingAccess }) {
	const { t } = useTranslation();
	const [status, setStatus] = useState<"granted" | "off" | "unknown">("unknown");
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		let revision = 0;
		const refresh = () => {
			const current = ++revision;
			void access.status().then(
				(value) => {
					if (current === revision) setStatus(value);
				},
				() => {
					if (current === revision) setStatus("unknown");
				},
			);
		};
		const stop = access.subscribeFocus(refresh);
		refresh();
		return () => {
			revision += 1;
			stop();
		};
	}, [access]);
	const title = t("connectors.desktop.screenRecording.title");
	if (status !== "off") return <ListValue title={title} value={t(`connectors.desktop.screenRecording.${status}`)} />;
	return (
		<>
			<ListRow
				title={title}
				subtitle={t("connectors.desktop.screenRecording.off")}
				trailing={t("connectors.openSystemSettings")}
				onClick={() => {
					setFailed(false);
					void access.openSettings().catch(() => setFailed(true));
				}}
			/>
			{failed ? (
				<li
					role="alert"
					className="px-[var(--spacing-4)] pb-[var(--spacing-2)] text-caption text-[var(--color-danger)]"
				>
					{t("connectors.openSystemSettingsFailed")}
				</li>
			) : null}
		</>
	);
}
