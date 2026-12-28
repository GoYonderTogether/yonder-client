import type { Member, UpdateBotRequest } from "@yonder/protocol";
import { ListGroup, ListRow } from "@yonder/ui-components";
import {
	findModelChoice,
	type ModelChoice,
	modelChoices,
	orderedModelIds,
	useProviders,
	useUpdateBot,
} from "@yonder/ui-data";
import { shellHaptic } from "@yonder/ui-shell";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AdvancedModelsRow, ModelChoiceList, ModelEffortField, ModelOrderList } from "../../shared/index.ts";

export type BotModelSubpage = "default" | "subtask" | "allowed";

export function BotModelPage({
	bot,
	page,
	onOpenPage,
	localModels = [],
}: {
	bot: Member;
	page?: BotModelSubpage | undefined;
	onOpenPage?: ((page: BotModelSubpage) => void) | undefined;
	localModels?: readonly ModelChoice[] | undefined;
}) {
	const { t } = useTranslation();
	const providers = useProviders({ liveDevices: Boolean(page) });
	const update = useUpdateBot();
	const [advanced, setAdvanced] = useState(false);
	const roles = bot.subtaskModelOrder !== undefined;
	const choices = modelChoices(providers.data, t("models.smart"));
	const subtasks = orderedModelIds(choices, bot.subtaskModelOrder);
	const chosen = findModelChoice(choices, bot.modelChoice);
	const hasOrder = bot.modelOrder !== undefined;
	const order = orderedModelIds(choices, bot.modelOrder, bot.modelChoice);
	const allowed = bot.allowedModelChoices?.map((id) => findModelChoice(choices, id)?.id ?? id);
	const selectedValues = allowed ?? choices.map((choice) => choice.id);
	const eligible = choices.filter((choice) => !allowed || allowed.includes(choice.id));
	const baseline = findModelChoice(eligible, providers.data?.baselineChoice);
	const inheritedSubtasks = orderedModelIds(choices, providers.data?.subtaskModelOrder);
	const inheritedDefault = inheritedSubtasks.length
		? inheritedSubtasks.find((id) => !allowed || allowed.includes(id))
		: (baseline?.id ?? allowed?.[0]);
	const subtask = findModelChoice(eligible, subtasks[0] ?? inheritedDefault);
	const blocked = providers.data && !subtask;
	const footer =
		update.isError || providers.isError ? (
			<span role="alert" className="text-[var(--color-danger)]">
				{t(providers.isError ? "app.loadFailed" : "models.modelSaveFailed")}
			</span>
		) : update.isSuccess && !update.isPending ? (
			<span role="status">{t("models.saved")}</span>
		) : providers.isLoading ? (
			<span role="status">{t("app.loading")}</span>
		) : undefined;
	const save = (input: UpdateBotRequest) => update.mutate({ id: bot.id, ...input });
	const orderPatch = (next: string[]): UpdateBotRequest => ({
		modelOrder: next.length ? next : null,
		...(!next.length ? { modelChoice: null } : {}),
		...(next[0] !== order[0] ? { modelEffort: null } : {}),
	});
	if (page === "allowed") {
		const toggle = (id: string, checked: boolean) => {
			const next = new Set(selectedValues);
			const official = choices.filter((choice) => choice.source === "platform").map((choice) => choice.id);
			for (const target of official.includes(id) ? official : [id]) {
				if (checked) next.add(target);
				else next.delete(target);
			}
			if (!next.size) return;
			const every = choices.every((choice) => next.has(choice.id));
			const clearsDefault = chosen && !next.has(chosen.id);
			const remaining = order.filter((id) => next.has(id));
			const remainingSubtasks = subtasks.filter((id) => next.has(id));
			save({
				allowedModelChoices: every ? null : [...next],
				...(remainingSubtasks.length !== subtasks.length
					? { subtaskModelOrder: remainingSubtasks.length ? remainingSubtasks : null }
					: {}),
				...(hasOrder
					? remaining.length !== order.length
						? orderPatch(remaining)
						: {}
					: clearsDefault
						? { modelChoice: null, modelEffort: null }
						: {}),
			});
		};
		return (
			<ModelChoiceList
				name={`bot-allowed-${bot.id}`}
				multiple
				selectedValues={selectedValues}
				choices={[...choices, ...localModels]}
				busy={update.isPending}
				footer={footer}
				onToggle={toggle}
			/>
		);
	}
	if (page === "subtask") {
		if (!roles) return <p role="status">{t("errors.not_found")}</p>;
		return (
			<ModelOrderList
				onDragStep={() => shellHaptic("selection")}
				choices={[...eligible, ...localModels]}
				order={subtasks}
				busy={update.isPending}
				inherited={{ title: t("models.followGlobal"), name: blocked ? t("models.noEligibleModels") : subtask?.name }}
				resetLabel={t("models.followGlobal")}
				hint={subtasks.length ? t("models.subtaskHint") : undefined}
				footer={footer}
				onChange={(next) => update.mutateAsync({ id: bot.id, subtaskModelOrder: next.length ? next : null })}
			/>
		);
	}
	if (page === "default") {
		return (
			<div className="flex flex-col gap-[var(--spacing-4)]">
				{hasOrder ? (
					<ModelOrderList
						onDragStep={() => shellHaptic("selection")}
						choices={[...eligible, ...localModels]}
						order={order}
						busy={update.isPending}
						inherited={{ title: t(roles ? "models.followGlobal" : "models.botModelFollowScene") }}
						resetLabel={roles ? t("models.followGlobal") : undefined}
						fallbackId={roles ? baseline?.id : undefined}
						footer={footer}
						onChange={(next) => update.mutateAsync({ id: bot.id, ...orderPatch(next) })}
					/>
				) : (
					<ModelChoiceList
						name={`bot-model-${bot.id}`}
						followValue=""
						followTitle={t("models.botModelFollowScene")}
						choices={[...eligible, ...localModels]}
						value={chosen && eligible.includes(chosen) ? chosen.id : ""}
						busy={update.isPending}
						footer={footer}
						onSelect={(id) => save({ modelChoice: id || null, modelEffort: null })}
					/>
				)}
				<ModelEffortField
					efforts={chosen && eligible.includes(chosen) ? chosen.efforts : undefined}
					value={bot.modelEffort ?? null}
					disabled={update.isPending || !chosen?.usable}
					onChange={(modelEffort) => save({ modelEffort })}
				/>
			</div>
		);
	}
	return (
		<ListGroup>
			<ListRow
				title={t(roles ? "models.primaryTitle" : "models.botModelDefault")}
				trailing={chosen?.name ?? t(roles ? "models.followGlobal" : "models.botModelFollowScene")}
				chevron
				onClick={() => onOpenPage?.("default")}
			/>
			{roles && (
				<ListRow
					title={t("models.subtaskTitle")}
					trailing={blocked ? t("models.noEligibleModels") : subtasks.length ? subtask?.name : t("models.followGlobal")}
					chevron
					onClick={() => onOpenPage?.("subtask")}
				/>
			)}
			{roles && <AdvancedModelsRow expanded={advanced} toggle={() => setAdvanced(!advanced)} />}
			{(!roles || advanced) && (
				<ListRow
					title={t("models.botModelAllowed")}
					trailing={allowed ? t("models.modelCount", { count: allowed.length }) : t("models.botModelAll")}
					chevron
					onClick={() => onOpenPage?.("allowed")}
				/>
			)}
		</ListGroup>
	);
}
