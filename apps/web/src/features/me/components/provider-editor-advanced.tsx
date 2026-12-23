import type { DeviceSummary } from "@yonder/protocol";
import { Checkbox, Disclosure, Field, InlineCard, SelectField, TextArea, TextField } from "@yonder/ui-components";
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import { type CustomHeaderRow, ProviderCustomHeaders } from "./provider-custom-headers.tsx";
import { CLOUD_PROVIDER, providerDeviceLabel } from "./provider-helpers.ts";

export const supportsDesktop = (candidate: DeviceSummary) => ["macos", "windows", "linux"].includes(candidate.platform);

export function ProviderEditorAdvanced({
	expanded,
	onToggle,
	saving,
	deviceId,
	devices,
	canRegister,
	onLocation,
	requiresDevice,
	alsoCloud,
	onAlsoCloud,
	cloudKey,
	cloudFirst,
	onCloudFirst,
	cloudUrl,
	onCloudUrl,
	note,
	onNote,
	headers,
	onHeaders,
}: {
	expanded: boolean;
	onToggle: () => void;
	saving: boolean;
	deviceId: string;
	devices: readonly DeviceSummary[];
	canRegister: boolean;
	onLocation: ((value: string) => void) | undefined;
	requiresDevice: boolean;
	alsoCloud: boolean;
	onAlsoCloud: (enabled: boolean) => void;
	cloudKey: ReactNode;
	cloudFirst: boolean;
	onCloudFirst: (first: boolean) => void;
	cloudUrl: string;
	onCloudUrl: (url: string) => void;
	note: string;
	onNote: (note: string) => void;
	headers: readonly CustomHeaderRow[];
	onHeaders: ((rows: CustomHeaderRow[]) => void) | undefined;
}) {
	const { t, i18n } = useTranslation();
	const panelId = useId();
	const noteId = useId();
	const locationOptions = [
		{ value: CLOUD_PROVIDER, label: t("models.cloud") },
		...devices
			.filter(
				(candidate) =>
					supportsDesktop(candidate) &&
					(candidate.id === deviceId || candidate.modelEndpoints?.length || (canRegister && candidate.current)),
			)
			.map((candidate) => ({
				value: candidate.id,
				label: providerDeviceLabel(candidate, t, i18n.resolvedLanguage ?? i18n.language),
			})),
		...(deviceId !== CLOUD_PROVIDER && !devices.some(({ id }) => id === deviceId)
			? [{ value: deviceId, label: t("models.deviceUnavailable") }]
			: []),
	];

	const location = locationOptions.find(({ value }) => value === deviceId);
	return (
		<InlineCard>
			<Disclosure
				label={t("models.advancedSettings")}
				expanded={expanded}
				controls={panelId}
				onToggle={onToggle}
				summary={location?.label}
			/>
			{expanded && (
				<div id={panelId} className="min-w-0 divide-y divide-[var(--color-border-subtle)]">
					<SelectField
						inline
						label={t("models.location")}
						value={deviceId}
						options={locationOptions}
						onChange={(value) => onLocation?.(value)}
						disabled={saving || !onLocation}
						requiredMark={requiresDevice}
					/>
					{deviceId !== CLOUD_PROVIDER && (
						<div className="flex min-h-[var(--control-md)] items-center">
							<Checkbox checked={alsoCloud} disabled={saving} onChange={(event) => onAlsoCloud(event.target.checked)}>
								{t("models.alsoCloud")}
							</Checkbox>
						</div>
					)}
					{alsoCloud ? (
						<>
							<SelectField
								inline
								label={t("models.transports")}
								disabled={saving}
								value={cloudFirst ? "cloud" : "device"}
								options={[
									{ value: "cloud", label: t("models.cloudFirst") },
									{ value: "device", label: t("models.deviceFirst") },
								]}
								onChange={(v) => onCloudFirst(v === "cloud")}
							/>
							<TextField
								inline
								label={t("models.cloudUrl")}
								value={cloudUrl}
								required
								type="url"
								disabled={saving}
								onChange={(e) => onCloudUrl(e.target.value)}
							/>
							{cloudKey}
						</>
					) : null}

					<Field inline htmlFor={noteId} label={t("models.note")}>
						<TextArea
							id={noteId}
							appearance="inline"
							rows={2}
							value={note}
							onChange={(event) => onNote(event.target.value)}
							placeholder={t("models.noteHint")}
							maxLength={500}
							disabled={saving}
						/>
					</Field>
					{onHeaders && <ProviderCustomHeaders rows={headers} disabled={saving} onChange={onHeaders} />}
				</div>
			)}
		</InlineCard>
	);
}
