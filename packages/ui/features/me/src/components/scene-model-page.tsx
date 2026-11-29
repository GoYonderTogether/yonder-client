import type { Scene, ScenePayer } from "@yonder/protocol";
import { Segmented } from "@yonder/ui-components";
import { modelChoices, sceneOf, useProviders, useSceneActions, useSceneModels } from "@yonder/ui-data";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { ModelChoiceList } from "./model-choice-list.tsx";
import { sceneHasPayer, sceneRadioValue, sceneUsesOwnKey } from "./scene-model.ts";

/**
 * One scene's own model: follow the fallback, pick an official model, or pick an own provider.
 * The memory and proactive scenes also choose who pays: the platform, or the person's quota. A
 * scene answering with the person's own provider pays with their key instead, so the payer choice
 * is replaced by that statement rather than left to disagree with the choice.
 *
 * Every change saves at once; the footer says 「已保存」 or the server's real failure.
 */
export function SceneModelPage({ scene }: { scene: Scene }) {
	const { t } = useTranslation();
	const scenes = useSceneModels();
	const providers = useProviders();
	const actions = useSceneActions();
	const [notice, setNotice] = useState<string | null>(null);
	const entry = sceneOf(scenes.data, scene);
	const choices = modelChoices(providers.data);
	if (!entry) {
		return (
			<p role="status" className="text-caption text-[var(--color-text-secondary)]">
				{scenes.isError ? t("app.loadFailed") : t("app.loading")}
			</p>
		);
	}
	const current = sceneRadioValue(entry);
	const pick = (choice: string | null) => {
		setNotice(null);
		actions.save.mutate(
			{ scene, body: { choice } },
			{ onSuccess: () => setNotice("models.saved"), onError: () => setNotice("models.saveFailed") },
		);
	};
	const setPayer = (payer: ScenePayer) => {
		setNotice(null);
		actions.save.mutate(
			{ scene, body: { choice: entry.choice, payer } },
			{ onSuccess: () => setNotice("models.saved"), onError: () => setNotice("models.saveFailed") },
		);
	};
	const footer: ReactNode =
		notice === null ? undefined : (
			<span
				role={notice === "models.saved" ? "status" : "alert"}
				className={notice === "models.saved" ? undefined : "text-[var(--color-danger)]"}
			>
				{t(notice)}
			</span>
		);
	return (
		<div className="flex flex-col gap-[var(--spacing-4)]">
			<ModelChoiceList
				name={`scene-${scene}`}
				followValue=""
				followTitle={t("models.followFallback")}
				choices={choices}
				value={current}
				busy={actions.save.isPending}
				footer={footer}
				onSelect={(next) => pick(next === "" ? null : next)}
			/>
			{sceneHasPayer(scene) ? (
				sceneUsesOwnKey(entry, choices) ? (
					<p className="text-caption text-[var(--color-text-secondary)]">{t("models.paidBy.key")}</p>
				) : (
					<PayerChoice
						value={entry.payer}
						busy={actions.save.isPending}
						label={t("models.payerTitle")}
						options={[
							{ value: "platform", label: t("models.payer.platform") },
							{ value: "quota", label: t("models.payer.quota") },
						]}
						onChange={setPayer}
					/>
				)
			) : null}
		</div>
	);
}

function PayerChoice({
	value,
	label,
	options,
	busy,
	onChange,
}: {
	value: ScenePayer;
	label: string;
	options: readonly { value: ScenePayer; label: string }[];
	busy: boolean;
	onChange: (payer: ScenePayer) => void;
}) {
	return (
		<Segmented
			aria-label={label}
			value={value}
			disabled={busy}
			options={options}
			onChange={(next) => onChange(next === "quota" ? "quota" : "platform")}
		/>
	);
}
