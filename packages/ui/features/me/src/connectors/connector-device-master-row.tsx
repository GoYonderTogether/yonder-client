import type { DeviceSummary } from "@yonder/protocol";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { deviceDisplayName } from "../components/device-display-name.ts";
import { DESKTOP_MEMBER } from "./connector-groups.ts";
import type { ScreenRecordingAccess } from "./local-files-adapter.ts";
import { ScreenRecordingPermission } from "./screen-recording-permission.tsx";

const SWITCH =
	"relative h-[var(--spacing-6)] w-[var(--spacing-10)] shrink-0 cursor-pointer appearance-none rounded-[var(--radius-full)] bg-[var(--color-border-strong)] transition-colors duration-[var(--duration-fast)] checked:bg-[var(--color-accent)] indeterminate:bg-[var(--color-accent)] indeterminate:opacity-60 disabled:cursor-not-allowed disabled:opacity-60 before:absolute before:top-[var(--spacing-1)] before:left-[var(--spacing-1)] before:size-[var(--spacing-4)] before:rounded-[var(--radius-full)] before:bg-[var(--color-switch-thumb)] before:transition-transform before:duration-[var(--duration-fast)] before:content-[''] checked:before:translate-x-[var(--spacing-4)] indeterminate:before:translate-x-[var(--spacing-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]";

/**
 * One device inside a connector, folded shut: the device's name and platform line, its master switch,
 * and — once opened by tapping the row anywhere but the switch — one row per capability under it.
 */
export function DeviceMasterRow({
	device,
	panel,
	open,
	onToggle,
	state,
	busy,
	masterDisabled,
	onMaster,
	error,
	members,
	memberSwitch,
	screenRecording,
	extras,
}: {
	device: DeviceSummary;
	panel: string;
	open: boolean;
	onToggle: () => void;
	state: "on" | "off" | "mixed";
	busy: string | null;
	masterDisabled: boolean;
	onMaster: () => void;
	error: ReactNode;
	members: readonly { id: string }[];
	memberSwitch: (memberId: string) => ReactNode;
	screenRecording: ScreenRecordingAccess | false | undefined;
	extras: ReactNode;
}) {
	const { t } = useTranslation();
	const deviceLine = `${t(`me.devices.platforms.${device.platform}`)}${device.current ? ` · ${t("me.account.sessionCurrent")}` : ""}${device.status === "offline" ? ` · ${t("me.devices.offline")}` : ""}`;
	return (
		<>
			<li className="border-b border-dashed border-[var(--color-border)] last:border-b-0">
				<div className="flex min-h-[var(--row-height)] items-center gap-[var(--spacing-3)] pe-[var(--spacing-4)]">
					<button
						type="button"
						aria-expanded={open}
						aria-controls={panel}
						className="flex min-w-0 flex-1 items-center gap-[var(--spacing-3)] self-stretch px-[var(--spacing-4)] py-[var(--spacing-2)] text-start hover:bg-[var(--color-bg-hover)]"
						onClick={onToggle}
					>
						<span className="flex min-w-0 flex-1 flex-col">
							<span className="truncate text-body text-[var(--color-text-primary)]">{deviceDisplayName(device)}</span>
							<span className="truncate text-caption text-[var(--color-text-tertiary)]">{deviceLine}</span>
						</span>
						<ChevronDown
							size={16}
							aria-hidden
							className={`shrink-0 text-[var(--color-text-tertiary)] transition-transform ${open ? "rotate-180" : ""}`}
						/>
					</button>
					<input
						type="checkbox"
						role="switch"
						aria-label={deviceDisplayName(device)}
						aria-checked={state === "mixed" ? "mixed" : state === "on"}
						checked={state === "on"}
						ref={(element) => {
							if (element) element.indeterminate = state === "mixed";
						}}
						disabled={busy !== null || masterDisabled}
						onChange={onMaster}
						className={SWITCH}
					/>
				</div>
				{error}
				{open ? (
					<ul id={panel} className="ms-[var(--spacing-4)] border-t border-dashed border-[var(--color-border)]">
						{members.flatMap((member) => {
							const row = memberSwitch(member.id);
							return member.id === DESKTOP_MEMBER && screenRecording
								? [row, <ScreenRecordingPermission key="screenRecording" access={screenRecording} />]
								: row;
						})}
					</ul>
				) : null}
			</li>
			{extras}
		</>
	);
}
