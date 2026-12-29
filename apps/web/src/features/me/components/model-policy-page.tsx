import type { ModelPolicy, Scene } from "@yonder/protocol";
import { Button, ListGroup, ListOption, ListSwitch } from "@yonder/ui-components";
import {
	ApiError,
	defaultChoiceId,
	findModelChoice,
	type ModelChoice,
	modelChoices,
	useModelPolicy,
	useProviders,
	useSaveModelPolicy,
} from "@yonder/ui-data";
import { ConfirmDialog, shellHaptic } from "@yonder/ui-shell";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ModelOrderList } from "../../shared/index.ts";
import { isBackgroundScene, NoModels, SceneModelPage } from "./scenes-section.tsx";

export function ModelPolicyPage({
	page,
	onSuppliers,
	scene,
	localModels,
}: {
	page: string | null;
	onSuppliers: () => void;
	scene: Scene | null;
	localModels: readonly ModelChoice[] | undefined;
}) {
	const { t } = useTranslation();
	const policy = useModelPolicy(!scene || isBackgroundScene(scene));
	const save = useSaveModelPolicy();
	const [confirmRevision, setConfirmRevision] = useState<number>();
	const providers = useProviders({ enabled: page === "background", liveDevices: page === "background" });
	if (scene) return <SceneModelPage scene={scene} policy={policy.data} localModels={localModels} />;
	if (policy.isError || (page === "background" && providers.isError))
		return (
			<Button
				variant="link"
				onClick={() => {
					void policy.refetch();
					if (page === "background") void providers.refetch();
				}}
			>
				{t("app.retry")}
			</Button>
		);
	const data = policy.data;
	if (!data || (page === "background" && !providers.data))
		return <p role="status">{t(data === null ? "errors.not_found" : "app.loading")}</p>;
	const footer = save.isError ? (
		<span role="alert" className="text-[var(--color-danger)]">
			{t(
				save.error instanceof ApiError && save.error.status === 409
					? "models.policy.conflict"
					: "models.modelSaveFailed",
			)}
		</span>
	) : undefined;
	const busy = save.isPending || policy.isFetching;
	if (page === "background") {
		const choices = modelChoices(providers.data, t("models.smart")).filter((choice) => choice.id.startsWith("mdl_"));
		if (!choices.length && !data.backgroundOrder?.length) return <NoModels onSuppliers={onSuppliers} />;
		const inherited = findModelChoice(
			choices,
			providers.data?.modelOrder?.[0] ?? defaultChoiceId(providers.data) ?? providers.data?.baselineChoice,
		);
		return (
			<ModelOrderList
				onDragStep={() => shellHaptic("selection")}
				choices={choices}
				order={data.backgroundOrder ?? []}
				inherited={{ title: t("models.followDefault"), name: inherited?.name ?? t("models.order.unavailable") }}
				resetLabel={t("models.followDefault")}
				hint={t("models.backgroundHint")}
				busy={busy}
				footer={footer}
				onChange={(order) => save.mutateAsync({ ...data, backgroundOrder: order.length ? order : null })}
			/>
		);
	}
	const update = (patch: Partial<ModelPolicy>) => save.mutate({ ...data, ...patch });
	const official = data.fallback === "official";
	const cloudAction = official ? (
		<span className="flex flex-wrap items-center justify-between gap-x-[var(--spacing-2)] text-[var(--color-text-secondary)]">
			{t(data.allowCloud ? "models.policy.cloudOn" : "models.policy.cloudOff")}
			<Button
				variant="link"
				size="sm"
				disabled={busy}
				onClick={() => (data.allowCloud ? update({ allowCloud: false }) : setConfirmRevision(data.revision))}
			>
				{t(data.allowCloud ? "models.policy.revoke" : "models.policy.grant")}
			</Button>
		</span>
	) : null;
	return (
		<div className="flex flex-col gap-[var(--spacing-4)]">
			<ListGroup
				title={t("models.policy.title")}
				footer={
					official ? (
						<>
							{cloudAction}
							{footer}
						</>
					) : (
						footer
					)
				}
			>
				{(["official", "own", "pause"] as const).map((fallback) => (
					<ListOption
						key={fallback}
						name="model-fallback"
						type="radio"
						value={fallback}
						title={t(`models.policy.${fallback}`)}
						subtitle={t(`models.policy.${fallback}Hint`)}
						checked={fallback === data.fallback}
						disabled={busy}
						onSelect={() => (fallback === "official" ? setConfirmRevision(data.revision) : update({ fallback }))}
					/>
				))}
			</ListGroup>
			{data.fallback !== "pause" && (
				<ListGroup>
					{data.fallback === "official" && (
						<ListSwitch
							title={t("models.policy.extra")}
							subtitle={t("models.policy.extraHint")}
							checked={data.allowExtra}
							busy={busy}
							onChange={(allowExtra) => update({ allowExtra })}
						/>
					)}
					{data.fallback === "own" && (
						<ListSwitch
							title={t("models.policy.cloud")}
							subtitle={t("models.policy.cloudHint")}
							checked={data.allowCloud}
							busy={busy}
							onChange={(allowCloud) => update({ allowCloud })}
						/>
					)}
				</ListGroup>
			)}
			{confirmRevision === data.revision && (
				<ConfirmDialog
					open
					tone="primary"
					compact
					title={t("models.policy.confirmTitle")}
					body={t(data.allowExtra ? "models.policy.confirmExtra" : "models.policy.confirmBase")}
					closeLabel={t("app.close")}
					cancelLabel={t("app.cancel")}
					confirmLabel={t("models.policy.confirm")}
					busy={busy}
					onCancel={() => setConfirmRevision(undefined)}
					onConfirm={() => {
						setConfirmRevision(undefined);
						update({ fallback: "official", allowCloud: true });
					}}
				/>
			)}
		</div>
	);
}
