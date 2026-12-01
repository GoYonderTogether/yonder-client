import type { ModelEffort } from "@yonder/protocol";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "../badge/badge.tsx";
import { SelectField } from "../field/select-field.tsx";
import { ListGroup, ListOption } from "./list.tsx";

interface ModelOption {
	id: string;
	name: string;
	source: "platform" | "own" | "device" | "local";
	providerName?: string;
	deviceName?: string;
	deviceStatus?: "online" | "offline";
	multiplier?: number;
	usable: boolean;
}

type ChoiceListProps = {
	name: string;
	choices: readonly ModelOption[];
	busy?: boolean;
	allowDevice?: boolean;
	allowLocal?: boolean;
	footer?: ReactNode;
} & (
	| {
			multiple?: false;
			followValue?: string;
			followTitle?: string;
			followSubtitle?: string | undefined;
			value: string;
			onSelect: (value: string) => void;
	  }
	| { multiple: true; selectedValues: readonly string[]; onToggle: (value: string, checked: boolean) => void }
);

export function ModelChoiceList(props: ChoiceListProps) {
	const { t } = useTranslation();
	const { name, choices, busy = false, allowDevice = true, allowLocal = false, footer } = props;
	return (
		<ListGroup footer={footer}>
			{!props.multiple && props.followValue !== undefined && props.followTitle ? (
				<ListOption
					name={name}
					value={props.followValue}
					title={props.followTitle}
					subtitle={props.followSubtitle}
					checked={props.value === props.followValue}
					disabled={busy}
					onSelect={() => props.onSelect(props.followValue ?? "")}
				/>
			) : null}
			{choices.map((choice) => {
				const checked = props.multiple ? props.selectedValues.includes(choice.id) : props.value === choice.id;
				const deviceStatus = choice.deviceStatus === "online" ? t("models.deviceOnline") : t("models.deviceOffline");
				const device = choice.deviceName ? `${choice.deviceName} · ${deviceStatus}` : deviceStatus;
				const deviceUnsupported = choice.source === "device" && !allowDevice;
				const localUnsupported = choice.source === "local" && !allowLocal;
				const localStatus = localUnsupported
					? t("models.localTaskOnly")
					: t(choice.usable ? "models.chatGpt.local" : "models.chatGpt.status.needs_reauth");
				const subtitle = [
					choice.providerName,
					choice.source === "device" ? device : undefined,
					deviceUnsupported ? t("models.scopeUnavailable") : undefined,
					choice.source === "local" ? localStatus : undefined,
				]
					.filter(Boolean)
					.join(" · ");
				return (
					<ListOption
						key={choice.id}
						name={name}
						value={choice.id}
						type={props.multiple ? "checkbox" : "radio"}
						title={choice.name}
						subtitle={subtitle || (!choice.usable && choice.source === "own" ? t("models.disabled") : undefined)}
						trailing={
							choice.source === "platform" ? (
								<span className="inline-flex items-center gap-[var(--spacing-1)]">
									<Badge tone="accent">{t("models.officialBadge")}</Badge>
									{choice.multiplier !== undefined ? (
										<Badge aria-label={t("models.modelMultiplier", { multiplier: choice.multiplier })}>
											{choice.multiplier}×
										</Badge>
									) : null}
								</span>
							) : undefined
						}
						checked={checked}
						disabled={
							busy ||
							deviceUnsupported ||
							localUnsupported ||
							(!choice.usable && !(props.multiple && checked)) ||
							(props.multiple === true && checked && props.selectedValues.length === 1)
						}
						onSelect={() => (props.multiple ? props.onToggle(choice.id, !checked) : props.onSelect(choice.id))}
					/>
				);
			})}
		</ListGroup>
	);
}

/** Only offer levels listed by the selected model. */
export function ModelEffortField({
	efforts,
	value,
	disabled = false,
	onChange,
}: {
	efforts: readonly ModelEffort[] | undefined;
	value: ModelEffort | null;
	disabled?: boolean;
	onChange: (value: ModelEffort | null) => void;
}) {
	const { t } = useTranslation();
	if (!efforts?.length) return null;
	return (
		<SelectField
			label={t("models.effortTitle")}
			value={value && efforts.includes(value) ? value : ""}
			disabled={disabled}
			options={[
				{ value: "", label: t("models.effortAuto") },
				...efforts.map((effort) => ({ value: effort, label: t(`models.effort.${effort}`) })),
			]}
			onChange={(next) => onChange(efforts.find((effort) => effort === next) ?? null)}
		/>
	);
}
