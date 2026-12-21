import { ListRow, ListValue } from "@yonder/ui-components";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ScreenRecordingAccess } from "./local-files-adapter.ts";

export function ScreenRecordingPermission({ access }: { access: ScreenRecordingAccess }) {
	const { t } = useTranslation();
	const [status, setStatus] = useState<"granted" | "off" | "unknown">("unknown");
	const revision = useRef(0);

	const [checking, setChecking] = useState(true);
	const [failed, setFailed] = useState(false);
	const refresh = useCallback(() => {
		const current = ++revision.current;
		setFailed(false);
		setChecking(true);
		void access
			.status()
			.then(
				(value) => {
					if (current === revision.current) setStatus(value);
				},
				() => {
					if (current === revision.current) setStatus("unknown");
				},
			)
			.finally(() => {
				if (current === revision.current) setChecking(false);
			});
	}, [access]);
	useEffect(() => {
		const stop = access.subscribeFocus(refresh);
		refresh();
		return () => {
			revision.current += 1;
			stop();
		};
	}, [access, refresh]);
	const title = t("connectors.desktop.screenRecording.title");
	if (status === "unknown" && !checking)
		return (
			<ListRow
				title={title}
				subtitle={t("connectors.desktop.screenRecording.unknown")}
				trailing={t("app.retry")}
				onClick={refresh}
			/>
		);
	if (status !== "off") return <ListValue title={title} value={t(`connectors.desktop.screenRecording.${status}`)} />;
	return (
		<>
			<ListRow
				title={title}
				subtitle={t("connectors.desktop.screenRecording.off")}
				trailing={t("connectors.openSystemSettings")}
				onClick={() => {
					setFailed(false);
					const current = revision.current;
					void access.openSettings().catch(() => {
						if (revision.current === current) setFailed(true);
					});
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
