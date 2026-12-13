import { MODEL_SCENES, type SaveSceneRequest, type Scene, type SceneModel, type ScenePayer } from "@yonder/protocol";
import { ListGroup, ListRow, Segmented } from "@yonder/ui-components";
import {
	defaultChoiceId,
	findModelChoice,
	type ModelChoice,
	modelChoices,
	orderedModelIds,
	sceneOf,
	useProviderActions,
	useProviders,
	useSceneActions,
	useSceneModels,
} from "@yonder/ui-data";
import { shellHaptic } from "@yonder/ui-shell";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { ModelChoiceList, ModelOrderList } from "../../shared/index.ts";

/** Who pays, as one of the three words the row shows. */
export type ScenePayerWord = "key" | "platform" | "quota";

/**
 * A scene an own provider answers is paid with the person's key — whether the scene chose it or is
 * following a fallback that is now that provider; a platform model is paid from the platform pool or
 * from the person's quota, as the scene records.
 */
export function scenePayerWord(scene: SceneModel, choices: readonly ModelChoice[]): ScenePayerWord {
	const answering = findModelChoice(choices, scene.effective.providerId);
	if (answering && answering.source !== "platform") return "key";
	return scene.effective.payer === "quota" ? "quota" : "platform";
}

/** Display name of the selected model, falling back to the model the server resolved. */
export function sceneModelName(scene: SceneModel, choices: readonly ModelChoice[]): string {
	return (
		findModelChoice(choices, scene.choice)?.name ??
		choices.find(
			(choice) => choice.providerId === scene.effective.providerId && choice.modelId === scene.effective.model,
		)?.name ??
		findModelChoice(choices, scene.effective.providerId)?.name ??
		scene.effective.model
	);
}

/** A path segment such as `scene-memory`, back to one of the five scenes. */
export function parseScenePage(page: string | null): Scene | null {
	if (!page?.startsWith("scene-")) return null;
	const scene = page.slice(6);
	return MODEL_SCENES.find((entry) => entry === scene) ?? null;
}

/** The radio list's checked value: null means following the fallback, its own `""` row. */
export function sceneRadioValue(scene: SceneModel, choices: readonly ModelChoice[] = []): string {
	return findModelChoice(choices, scene.choice)?.id ?? scene.choice ?? "";
}

/** Only the memory and proactive scenes take a payer choice; the other three keep their own pool. */
export function sceneHasPayer(scene: Scene): boolean {
	return scene === "memory" || scene === "proactive";
}

/** A scene that answers with an own provider shows its key instead of a payer choice. */
export function sceneUsesOwnKey(scene: SceneModel, choices: readonly ModelChoice[]): boolean {
	return scenePayerWord(scene, choices) === "key";
}

export function FallbackModelSection({
	subtask = false,
	localModels = [],
}: {
	subtask?: boolean;
	localModels?: readonly ModelChoice[] | undefined;
}) {
	const { t } = useTranslation();
	const providers = useProviders({ liveDevices: true });
	const actions = useProviderActions();
	const choices = modelChoices(providers.data);
	const current = defaultChoiceId(providers.data);
	const ordered = providers.data?.modelOrder !== undefined;
	const action = ordered ? actions.setDefaultOrder : actions.setDefault;
	const saved = action.isSuccess && !action.isPending;
	const footer =
		action.isError || providers.isError ? (
			<span role="alert" className="text-[var(--color-danger)]">
				{t(providers.isError ? "app.loadFailed" : "models.modelSaveFailed")}
			</span>
		) : saved ? (
			<span role="status">{t("models.saved")}</span>
		) : providers.isLoading ? (
			<span role="status">{t("app.loading")}</span>
		) : undefined;
	const list = providers.data;
	const roles = list?.subtaskModelOrder !== undefined;
	if (subtask && !roles) return footer ?? <p role="status">{t("errors.not_found")}</p>;
	if (ordered && list) {
		const baseline = findModelChoice(choices, list.baselineChoice);
		const order = subtask
			? orderedModelIds(choices, list.subtaskModelOrder)
			: orderedModelIds(choices, list.modelOrder, roles && current === baseline?.id ? null : current);
		return (
			<ModelOrderList
				onDragStep={() => shellHaptic("selection")}
				choices={[...choices, ...localModels]}
				order={order}
				keepOne={!roles}
				fallbackId={roles && !subtask ? baseline?.id : undefined}
				inherited={subtask ? { title: t("models.platformDefault"), name: baseline?.name } : undefined}
				hint={subtask && order.length ? t("models.subtaskHint") : undefined}
				resetLabel={roles ? t("models.resetOrder") : undefined}
				busy={actions.setDefaultOrder.isPending}
				footer={footer}
				onChange={(next) => {
					const value = next.length && (subtask || next.length !== 1 || next[0] !== baseline?.id) ? next : null;
					return actions.setDefaultOrder.mutateAsync(subtask ? { subtaskModelOrder: value } : value);
				}}
			/>
		);
	}
	return (
		<ModelChoiceList
			name="fallback-model"
			choices={[...choices, ...localModels]}
			allowDevice={false}
			value={findModelChoice(choices, current)?.id ?? ""}
			busy={actions.setDefault.isPending}
			footer={footer}
			onSelect={(id) => actions.setDefault.mutate(id)}
		/>
	);
}

/**
 * 「按场景选择」: one row per scene with its selection.
 * A row opens the scene's own radio page; nothing is edited in place here, so the list stays a
 * readable summary of the five scenes.
 */
export function ScenesSection({ onOpenPage }: { onOpenPage: (page: string) => void }) {
	const { t } = useTranslation();
	const scenes = useSceneModels();
	const providers = useProviders();
	const choices = modelChoices(providers.data);
	return (
		<ListGroup
			title={t("models.scenesTitle")}
			footer={
				scenes.isError ? (
					<span role="alert" className="text-[var(--color-danger)]">
						{t("app.loadFailed")}
					</span>
				) : undefined
			}
		>
			{MODEL_SCENES.map((scene) => {
				const entry = sceneOf(scenes.data, scene);
				return (
					<ListRow
						key={scene}
						title={t(`models.scene.${scene}`)}
						trailing={
							entry ? (entry.choice ? sceneModelName(entry, choices) : t("models.followFallback")) : t("app.loading")
						}
						chevron
						disabled={!entry}
						onClick={() => onOpenPage(`scene-${scene}`)}
					/>
				);
			})}
		</ListGroup>
	);
}

/**
 * One scene's own model: follow the fallback, pick an official model, or pick an own provider.
 * The memory and proactive scenes also choose who pays: the platform, or the person's quota.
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
