import type { ConnectorId, ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { Button, ConnectorArtwork } from "@yonder/ui-components";
import { useConnectorActions } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DeviceReference } from "../../shared/device-reference.tsx";
import { deviceDisplayName } from "../components/devices-section.tsx";
import { isBlockedPermissionStatus, limitedReadSkippedWrite, requiresOsPrepare } from "./connector-descriptors.ts";
import { deviceGrantActions } from "./connector-device-grants.ts";
import { type ConnectorGroup, computerCapability, memberGrant, memberKey } from "./connector-groups.ts";
import { FileAccessSelect } from "./file-access-select.tsx";
import { canConfigureConnector, type LocalFilesAdapter } from "./local-files-adapter.ts";

export function DeviceAccess({
	device,
	groups,
	instances,
	localFiles,
}: {
	device: DeviceSummary;
	groups: readonly ConnectorGroup[];
	instances: readonly ConnectorInstance[];
	localFiles: LocalFilesAdapter;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const actions = useConnectorActions();
	const [choice, setChoice] = useState<Set<string> | null>(null);
	const [busy, setBusy] = useState(false);
	const [done, setDone] = useState<Set<string>>(new Set());
	const [failed, setFailed] = useState<string[]>([]);
	const blocked = (id: ConnectorId) => isBlockedPermissionStatus(localFiles.permissionStatus?.(id));
	const deviceGrants = instances.filter((item) => item.deviceId === device.id && item.scope === "device");
	const hasRead = deviceGrants.some((item) => item.connectorId === "local-files");
	const legacy =
		!hasRead && deviceGrants.some((item) => item.connectorId === "computer-control" && item.capabilities.fileTools);
	const available = groups
		.flatMap((group) => group.members)
		.filter((member) => {
			if (legacy && member.id === "local-files") return false;
			if (!canConfigureConnector(device, member, localFiles) || memberGrant(member, instances)) return false;
			if (!requiresOsPrepare(member.id)) return !member.id.startsWith("custom:");
			if (!localFiles.prepare || blocked(member.id)) return false;
			if (member.id.endsWith("-write") && blocked(member.id.slice(0, -6) as ConnectorId)) return false;
			return limitedReadSkippedWrite("apple-contacts", localFiles.permissionStatus?.("apple-contacts")) !== member.id;
		});
	const offerRead = available.some((member) => member.id === "local-files");
	const offerWrite = available.some((member) => member.id === "computer-control");
	const selected = available.filter(
		(member) =>
			choice?.has(member.id) &&
			!done.has(member.id) &&
			(member.id !== "computer-control" || hasRead || choice.has("local-files") || done.has("local-files")),
	);
	if (!device.current || (!choice && (device.status !== "online" || !available.length))) return null;

	async function allow() {
		if (busy || !selected.length || device.status !== "online") return;
		setBusy(true);
		const failures: string[] = [];
		const { enable } = deviceGrantActions(device, instances, localFiles, actions);
		const controls = selected.filter(computerCapability);
		const other = selected.filter((member) => !computerCapability(member));
		const skippedWrites = new Set<string>();
		try {
			for (const member of other) {
				try {
					if (skippedWrites.has(member.id)) throw new Error("permission_denied");
					if (requiresOsPrepare(member.id)) {
						const result =
							member.id === "apple-files"
								? await localFiles.prepare?.(member.id, { rememberDirectory: true })
								: await localFiles.prepare?.(member.id);
						const skipped = limitedReadSkippedWrite(member.id, result);
						if (skipped) skippedWrites.add(skipped);
					}
					await enable(member);
				} catch {
					skippedWrites.add(`${member.id}-write`);
					failures.push(memberKey(member));
				}
			}
			// All four computer capabilities share one revision and must be written together.
			const [first, ...rest] = controls;
			if (
				first &&
				controls.some((member) => member.id === "computer-control") &&
				!hasRead &&
				(!choice?.has("local-files") || failures.includes("localFiles"))
			) {
				failures.push(...controls.map(memberKey));
			} else if (first) {
				try {
					await enable(first, rest);
				} catch {
					failures.push(...controls.map(memberKey));
				}
			}
		} finally {
			setBusy(false);
			setFailed(failures);
			setDone(
				(previous) =>
					new Set([
						...previous,
						...selected.filter((member) => !failures.includes(memberKey(member))).map((member) => member.id),
					]),
			);
			if (!failures.length) setChoice(null);
			else
				setChoice(
					new Set(selected.filter((member) => failures.includes(memberKey(member))).map((member) => member.id)),
				);
		}
	}
	const remaining = available.filter(
		(member) =>
			!done.has(member.id) && (member.id !== "computer-control" || hasRead || offerRead || done.has("local-files")),
	);
	const total =
		selected.length -
		(selected.some((item) => item.id === "local-files") && selected.some((item) => item.id === "computer-control")
			? 1
			: 0);
	const all = () => new Set(remaining.map((member) => member.id));
	return (
		<>
			<Button
				size="sm"
				className="shrink-0"
				onClick={() => {
					setChoice(new Set());
					setFailed([]);
					setDone(new Set());
				}}
			>
				{t("connectors.bulkConnect")}
			</Button>
			{choice && (
				<Overlay
					open
					mode={mode}
					title={t("connectors.sheet.batch")}
					mobilePresentation={available.length > 4 ? "large-sheet" : "sheet"}
					footer={
						<Button
							className="w-full"
							size="lg"
							variant="primary"
							loading={busy}
							disabled={busy || !selected.length || device.status !== "online"}
							onClick={() => void allow()}
						>
							{device.status === "offline" ? t("me.devices.offline") : t("connectors.sheet.allowSelected", { total })}
						</Button>
					}
					closeLabel={t("app.close")}
					onClose={() => {
						if (!busy) setChoice(null);
					}}
				>
					<div className="flex flex-col gap-[var(--spacing-3)] p-[var(--spacing-4)]">
						<div className="flex items-center justify-between gap-[var(--spacing-2)]">
							<DeviceReference name={deviceDisplayName(device)} device={device} status={device.status} />
							<Button
								size="sm"
								disabled={busy || !remaining.length}
								onClick={() => setChoice(selected.length === remaining.length ? new Set() : all())}
							>
								{t(selected.length === remaining.length ? "connectors.sheet.clear" : "connectors.sheet.all")}
							</Button>
						</div>
						<p className="text-caption text-[var(--color-text-secondary)]">
							{t("connectors.sheet.review")}
							{selected.some(
								({ id }) =>
									id.endsWith("-write") ||
									id === "computer-control" ||
									["android-clock", "android-files", "android-contacts", "android-calendar"].includes(id),
							) && <> {t("connectors.sheet.writeRisk")}</>}
							{selected.some((member) => computerCapability(member) && member.id !== "computer-control") && (
								<> {t("connectors.sheet.controlRisk")}</>
							)}
						</p>
						{failed.length > 0 && (
							<p role="alert" className="text-caption text-[var(--color-danger)]">
								{t("connectors.sheet.skipped", { names: failed.map((key) => t(`connectors.${key}.name`)).join(", ") })}
							</p>
						)}
						{remaining.map((member) => {
							if (member.id === "computer-control" && !hasRead && offerRead && !done.has("local-files")) return null;
							if (member.id === "local-files" && offerWrite)
								return (
									<div key={member.id} className="flex flex-col gap-1 py-2">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span>{t("connectors.fileAccess.name")}</span>
											<FileAccessSelect
												disabled={busy}
												value={choice.has("computer-control") ? "write" : choice.has("local-files") ? "read" : "off"}
												onChange={(value) => {
													const next = new Set(choice);
													next.delete("computer-control");
													next.delete("local-files");
													if (value !== "off") next.add("local-files");
													if (value === "write") next.add("computer-control");
													setChoice(next);
												}}
											/>
										</div>
										<span className="text-caption text-[var(--color-text-secondary)]">
											{t(
												choice.has("computer-control")
													? "connectors.fileAccess.writeHint"
													: choice.has("local-files")
														? "connectors.fileAccess.readHint"
														: "connectors.fileAccess.offHint",
											)}
										</span>
									</div>
								);
							const key = memberKey(member);
							const description =
								member.id === "local-files"
									? "readScope"
									: member.id === "computer-control"
										? "fileToolsScope"
										: `${key}.description`;
							return (
								<label
									key={member.id}
									data-focus-frame
									className="-mx-[var(--spacing-1)] flex items-center gap-[var(--spacing-3)] rounded-[var(--radius-xs)] border-b border-[var(--color-border-subtle)] px-[var(--spacing-1)] py-[var(--spacing-2)]"
								>
									<ConnectorArtwork id={member.id} size={30} />
									<span className="flex-1">
										<span className="block text-body font-medium">{t(`connectors.${key}.name`)}</span>
										<span className="block text-caption text-[var(--color-text-secondary)]">
											{t(`connectors.${description}`)}
										</span>
									</span>
									<input
										data-focus-proxy
										type="checkbox"
										disabled={busy}
										aria-label={t(`connectors.${key}.name`)}
										checked={choice.has(member.id)}
										className="size-5 accent-[var(--color-accent)]"
										onChange={(event) => {
											const next = new Set(choice);
											if (event.target.checked) next.add(member.id);
											else next.delete(member.id);
											setChoice(next);
										}}
									/>
								</label>
							);
						})}
					</div>
				</Overlay>
			)}
		</>
	);
}
