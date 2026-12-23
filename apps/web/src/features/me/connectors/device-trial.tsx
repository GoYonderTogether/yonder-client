import type { ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { useTranslation } from "react-i18next";
import { deviceDisplayName } from "../components/devices-section.tsx";
import { type MemberDefinition, memberGrant, memberKey } from "./connector-groups.ts";

export function DeviceTrial({
	device,
	members,
	grants,
	onTry,
}: {
	device: DeviceSummary;
	members: readonly MemberDefinition[];
	grants: readonly ConnectorInstance[];
	onTry: (draft: string) => void;
}) {
	const { t } = useTranslation();
	const enabled = members.filter((member) => memberGrant(member, grants));
	if (!enabled.length) return null;
	const ready =
		device.status === "online" && grants.some((grant) => grant.scope === "device" && grant.status === "online");
	const names = enabled
		.map((member) => t(`connectors.${memberKey(member)}.name`))
		.join(t("connectors.capabilitySeparator"));
	return (
		<li className="flex items-center gap-[var(--spacing-3)] px-[var(--spacing-4)] py-[var(--spacing-2)] text-caption text-[var(--color-text-tertiary)]">
			<Button
				className="shrink-0 whitespace-nowrap"
				size="sm"
				disabled={!ready}
				onClick={() => onTry(t("connectors.enabledTrial", { device: deviceDisplayName(device), names }))}
			>
				{t("connectors.sheet.try")}
			</Button>
			{!ready && t("connectors.sheet.tryOffline")}
		</li>
	);
}
