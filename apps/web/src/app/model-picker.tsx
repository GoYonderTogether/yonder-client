import type { ModelEffort } from "@yonder/protocol";
import { Menu, type MenuItem } from "@yonder/ui-components";
import type { ModelChoice } from "@yonder/ui-data";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DeviceText } from "../features/shared/device-reference.tsx";
import { modelChoicePresentation, modelOptions } from "../features/shared/model-choice.tsx";

export interface ModelPickerProps {
	choices: readonly ModelChoice[];
	choice: ModelChoice | undefined;
	effort: ModelEffort | null;
	onChange: (choice: ModelChoice | undefined, effort: ModelEffort | null) => void;
	busy?: boolean;
	allowLocal?: boolean;
	localHint?: string;
	hideFollow?: boolean;
	followLabel?: string;
	effectiveName?: string;
	effectiveEffort?: ModelEffort | null;
}

// Both menus align with the composer frame, above the draft.
const surface = "min-w-0! mb-[var(--spacing-2)]! max-h-[min(42dvh,22rem)] overflow-y-auto overscroll-contain";
const trigger =
	"h-[var(--composer-button-size)] rounded-[var(--radius-control-sm)] px-[var(--spacing-1)] text-caption hover:bg-[var(--color-bg-hover)] disabled:opacity-[var(--opacity-disabled)]";
const check = <Check size={16} className="text-[var(--color-accent)]" aria-hidden />;

export function ModelPicker({
	choices,
	choice,
	effort,
	onChange,
	busy,
	allowLocal = false,
	localHint,
	hideFollow,
	followLabel,
	effectiveName,
	effectiveEffort,
}: ModelPickerProps) {
	const { t } = useTranslation();
	const follow = followLabel ?? t("models.taskModelFollow");
	const name =
		effectiveName ??
		(choice?.source === "local" && localHint ? `${choice.name} · ${t("models.localTextOnly")}` : choice?.name) ??
		follow;
	const level = effectiveEffort === undefined ? effort : effectiveEffort;
	const strength = level ? t(`models.effort.${level}`) : t("models.effortAuto");
	const options: MenuItem[] = hideFollow
		? []
		: [{ id: "", label: follow, checked: !choice, trailing: !choice ? check : null }];
	for (const model of modelOptions(choices, choice ? [choice.id] : [])) {
		const { subtitle: detail, badges, scopeBlocked } = modelChoicePresentation(model, { allowLocal }, t);
		const subtitle =
			model.source === "local" && model.usable && localHint
				? [model.providerName, localHint].filter(Boolean).join(" · ")
				: detail;
		const selected = model.id === choice?.id;
		options.push({
			id: model.id,
			label: model.name,
			labelContent: (
				<span className="block whitespace-normal [overflow-wrap:anywhere]">
					{model.name}
					{subtitle && (
						<span className="block text-caption text-[var(--color-text-secondary)]">
							<DeviceText embedded name={model.deviceName} text={subtitle} status={model.deviceStatus} />
						</span>
					)}
				</span>
			),
			...(subtitle && { description: subtitle }),
			disabled: !model.usable || scopeBlocked,
			checked: selected,
			trailing: (
				<span aria-hidden className="flex items-center gap-[var(--spacing-1)]">
					{badges}
					{selected && check}
				</span>
			),
		});
	}
	return (
		<div className="flex min-w-0 items-center">
			<Menu
				label={t("models.taskModel")}
				side="top"
				align="start"
				className="static! min-w-0"
				surfaceClassName={`${surface} w-[min(20rem,100%)]`}
				items={options}
				onSelect={(id) => {
					if (id === choice?.id && choice.usable) return;
					const next = choices.find((item) => item.id === id);
					if (!id || next?.usable) onChange(next, null);
				}}
				trigger={(props) => (
					<button
						{...props}
						type="button"
						title={name}
						aria-label={`${t("models.taskModel")} ${name}`}
						disabled={busy || !options.length}
						className={`${trigger} truncate font-medium text-[var(--color-text-primary)]`}
					>
						{name}
					</button>
				)}
			/>
			{choice?.efforts?.length ? (
				<Menu
					label={t("models.effortTitle")}
					side="top"
					align="start"
					className="static! shrink-0"
					surfaceClassName={`${surface} w-[min(11rem,100%)]`}
					items={[null, ...choice.efforts].map((key) => ({
						id: key ?? "",
						label: key ? t(`models.effort.${key}`) : t("models.effortAuto"),
						checked: key === effort,
						trailing: key === effort ? check : null,
					}))}
					onSelect={(id) => onChange(choice, choice.efforts?.find((value) => value === id) ?? null)}
					trigger={(props) => (
						<button
							{...props}
							type="button"
							aria-label={`${t("models.effortTitle")} ${strength}`}
							disabled={busy || !choice.usable}
							className={`${trigger} text-[var(--color-text-secondary)]`}
						>
							{strength}
						</button>
					)}
				/>
			) : level ? (
				<span className="shrink-0 text-caption text-[var(--color-text-secondary)]">{strength}</span>
			) : null}
		</div>
	);
}
