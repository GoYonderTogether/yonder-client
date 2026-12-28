import type { ModelEffort } from "@yonder/protocol";
import { Badge, ListGroup, ListOption, SelectField } from "@yonder/ui-components";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { DeviceText } from "./device-reference.tsx";

export interface ModelOption {
	id: string;
	name: string;
	source: "platform" | "own" | "device" | "local";
	providerName?: string;
	deviceName?: string;
	deviceStatus?: "online" | "offline";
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

/** Preserve a saved official ID, but offer a single automatic option for new selections. */
export function modelOptions<T extends ModelOption>(choices: readonly T[], selected: readonly string[]) {
	const official =
		choices.find((choice) => choice.source === "platform" && selected.includes(choice.id)) ??
		choices.find((choice) => choice.source === "platform");
	return choices.filter((choice) => choice.source !== "platform" || choice === official);
}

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
			{modelOptions(choices, props.multiple ? props.selectedValues : [props.value]).map((choice) => {
				const checked = props.multiple ? props.selectedValues.includes(choice.id) : props.value === choice.id;
				const { subtitle, badges, scopeBlocked } = modelChoicePresentation(choice, { allowDevice, allowLocal }, t);
				return (
					<ListOption
						key={choice.id}
						name={name}
						value={choice.id}
						type={props.multiple ? "checkbox" : "radio"}
						title={choice.name}
						subtitle={
							subtitle ? (
								<DeviceText embedded name={choice.deviceName} text={subtitle} status={choice.deviceStatus} />
							) : undefined
						}
						trailing={badges}
						checked={checked}
						disabled={
							busy ||
							scopeBlocked ||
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

export function modelChoicePresentation(
	choice: ModelOption,
	{ allowDevice = true, allowLocal = false }: { allowDevice?: boolean; allowLocal?: boolean },
	t: ReturnType<typeof useTranslation>["t"],
) {
	const deviceUnsupported = choice.source === "device" && !allowDevice;
	const localUnsupported = choice.source === "local" && !allowLocal;
	const deviceStatus =
		choice.deviceStatus === "online"
			? t("models.deviceOnline")
			: choice.deviceStatus === "offline"
				? t("models.deviceOffline")
				: t("me.devices.unknown");
	const subtitle = [
		choice.providerName,
		choice.source === "own" && choice.usable ? t("models.ownCostHint") : undefined,
		choice.source === "device" ? choice.deviceName : undefined,
		choice.source === "device" ? deviceStatus : undefined,
		deviceUnsupported ? t("models.scopeUnavailable") : undefined,
		choice.source === "local"
			? t(
					localUnsupported
						? "models.localTaskOnly"
						: choice.usable
							? "models.chatGpt.local"
							: "models.chatGpt.status.needs_reauth",
				)
			: undefined,
	]
		.filter(Boolean)
		.join(" · ");
	const badges =
		choice.source === "platform" ? (
			<Badge tone="accent">{t("models.officialBadge")}</Badge>
		) : (
			<Badge>{t("models.ownBadge")}</Badge>
		);
	return {
		badges,
		subtitle: subtitle || (!choice.usable && choice.source === "own" ? t("models.disabled") : undefined),
		scopeBlocked: deviceUnsupported || localUnsupported,
	};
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
