import { ListGroup, ListSwitch } from "@yonder/ui-components";
import { useData, usePerson } from "@yonder/ui-data";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { hasDeveloperDiagnostics } from "../lib/device-diagnostics-api.ts";
import {
	deviceDiagnosticsEnabled,
	setDeviceDiagnosticsEnabled,
	supportsDeviceDiagnostics,
} from "../lib/device-diagnostics-preference.ts";

export function DeviceDiagnosticsSetting() {
	const personId = usePerson()?.id;
	return personId && supportsDeviceDiagnostics() ? <DiagnosticsOptIn key={personId} personId={personId} /> : null;
}

function DiagnosticsOptIn({ personId }: { personId: string }) {
	const { t } = useTranslation();
	const { client, storage } = useData();
	const [allowed, setAllowed] = useState(false);
	const [enabled, setEnabled] = useState(() => deviceDiagnosticsEnabled(storage, personId));
	const [error, setError] = useState(false);
	useEffect(() => {
		const controller = new AbortController();
		void hasDeveloperDiagnostics(client, controller.signal).then((result) => {
			if (!controller.signal.aborted) setAllowed(result);
		});
		return () => controller.abort();
	}, [client]);

	if (!allowed) return null;
	return (
		<ListGroup>
			<ListSwitch
				title={t("me.general.developerDiagnostics.title")}
				subtitle={t("me.general.developerDiagnostics.description")}
				checked={enabled}
				error={error ? t("me.general.developerDiagnostics.error") : undefined}
				onChange={(next) => {
					const saved = setDeviceDiagnosticsEnabled(storage, personId, next);
					setEnabled(saved);
					setError(saved !== next);
				}}
			/>
		</ListGroup>
	);
}
