import { Segmented } from "@yonder/ui-components";
import { DiscardChangesDialog } from "@yonder/ui-shell";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ProviderPreset } from "./provider-helpers.ts";

const PRESETS: ProviderPreset[] = [
	{ id: "custom", name: "", baseUrl: "", models: "", keyUrl: null },
	{
		id: "deepseek",
		name: "DeepSeek",
		baseUrl: "https://api.deepseek.com",
		models: "deepseek-flash",
		keyUrl: "https://platform.deepseek.com/api_keys",
	},
];

export function ProviderPresetPicker({
	value,
	dirty,
	disabled,
	onChange,
}: {
	value: string;
	dirty: boolean;
	disabled: boolean;
	onChange: (next: ProviderPreset) => void;
}) {
	const { t } = useTranslation();
	const group = useRef<HTMLDivElement>(null);
	const [pending, setPending] = useState<ProviderPreset | null>(null);

	// On cancel the radio which opened the dialog is no longer the checked one.
	useEffect(() => {
		if (!pending) return;
		return () => group.current?.querySelector<HTMLInputElement>("input:checked")?.focus({ preventScroll: true });
	}, [pending]);

	return (
		<div ref={group} className="flex">
			<Segmented
				aria-label={t("models.presetLabel")}
				options={PRESETS.map(({ id, name }) => ({ value: id, label: name || t("models.presetCustom") }))}
				value={value}
				onChange={(id) => {
					const next = PRESETS.find((entry) => entry.id === id);
					if (!next || id === value) return;
					if (dirty) setPending(next);
					else onChange(next);
				}}
				disabled={disabled}
			/>
			{pending && (
				<DiscardChangesDialog
					open
					body={t("models.discard")}
					onCancel={() => setPending(null)}
					onConfirm={() => {
						setPending(null);
						onChange(pending);
					}}
				/>
			)}
		</div>
	);
}
