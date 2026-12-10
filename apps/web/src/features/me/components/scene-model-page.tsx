import type { SaveSceneRequest, Scene, ScenePayer } from "@yonder/protocol";
import { Segmented } from "@yonder/ui-components";
import {
	defaultChoiceId,
	findModelChoice,
	type ModelChoice,
	modelChoices,
	orderedModelIds,
	sceneOf,
	useProviders,
	useSceneActions,
	useSceneModels,
} from "@yonder/ui-data";
import { shellHaptic } from "@yonder/ui-shell";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { ModelChoiceList, ModelOrderList } from "../../shared/index.ts";
import { sceneHasPayer, sceneRadioValue, sceneUsesOwnKey } from "./scene-model.ts";

/**
 * One scene's own model: follow the fallback, pick an official model, or pick an own provider.
 * The memory and proactive scenes also choose who pays: the platform, or the person's quota. A
 * scene answering with the person's own provider pays with their key instead, so the payer choice
 * is replaced by that statement rather than left to disagree with the choice.
 *
 * Every change saves at once; the footer says 「已保存」 or the server's real failure.
 */
export function SceneModelPage({
	scene,
	localModels = [],
}: {
	scene: Scene;
	localModels?: readonly ModelChoice[] | undefined;
}) {
	const { t } = useTranslation();
	const scenes = useSceneModels();
	const providers = useProviders({ liveDevices: true });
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
	const current = sceneRadioValue(entry, choices);
	const fallback = findModelChoice(choices, defaultChoiceId(providers.data));
	const ranked = entry.modelOrder ?? (entry.choice === null ? providers.data?.modelOrder : null);
	const usesOnlyOwnKeys = ranked?.length
		? !ranked.some((id) => findModelChoice(choices, id)?.source === "platform")
		: sceneUsesOwnKey(entry, choices);
	const allowDevice = scene === "chat" || scene === "task";
	const noticeCallbacks = {
		onSuccess: () => setNotice("models.saved"),
		onError: () => setNotice("models.modelSaveFailed"),
	};
	const save = (body: SaveSceneRequest) => {
		setNotice(null);
		actions.save.mutate({ scene, body }, noticeCallbacks);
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
			{entry.modelOrder !== undefined ? (
				<ModelOrderList
					onDragStep={() => shellHaptic("selection")}
					choices={[...choices, ...localModels]}
					order={orderedModelIds(choices, entry.modelOrder, current)}
					allowDevice={allowDevice}
					busy={actions.save.isPending}
					inherited={{ title: t("models.followFallback"), name: fallback?.name }}
					footer={footer}
					onChange={(order) => {
						setNotice(null);
						const body = order.length ? { modelOrder: order } : { modelOrder: null, choice: null };
						return actions.save.mutateAsync({ scene, body }, noticeCallbacks);
					}}
				/>
			) : (
				<ModelChoiceList
					name={`scene-${scene}`}
					followValue=""
					followTitle={t("models.followFallback")}
					followSubtitle={fallback?.name}
					allowDevice={allowDevice}
					choices={[...choices, ...localModels]}
					value={current}
					busy={actions.save.isPending}
					footer={footer}
					onSelect={(next) => save({ choice: next || null })}
				/>
			)}
			{sceneHasPayer(scene) ? (
				usesOnlyOwnKeys ? (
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
						onChange={(payer) => save({ payer })}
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
