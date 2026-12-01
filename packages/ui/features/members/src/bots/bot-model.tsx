import type { Member, UpdateBotRequest } from "@yonder/protocol";
import { ListGroup, ListRow, ModelChoiceList, ModelEffortField } from "@yonder/ui-components";
import { findModelChoice, type ModelChoice, modelChoices, useProviders, useUpdateBot } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";

export type BotModelSubpage = "default" | "allowed";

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
	const choices = modelChoices(providers.data);
	const chosen = findModelChoice(choices, bot.modelChoice);
	const allowed = bot.allowedModelChoices?.map((id) => findModelChoice(choices, id)?.id ?? id);
	const selectedValues = allowed ?? choices.map((choice) => choice.id);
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
	if (page === "allowed") {
		const toggle = (id: string, checked: boolean) => {
			const next = new Set(selectedValues);
			if (checked) next.add(id);
			else next.delete(id);
			if (!next.size) return;
			const every = choices.every((choice) => next.has(choice.id));
			const clearsDefault = chosen && !next.has(chosen.id);
			save({
				allowedModelChoices: every ? null : [...next],
				...(clearsDefault ? { modelChoice: null, modelEffort: null } : {}),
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
	if (page === "default") {
		const eligible = choices.filter((choice) => !allowed || allowed.includes(choice.id));
		return (
			<div className="flex flex-col gap-[var(--spacing-4)]">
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
				title={t("models.botModelDefault")}
				trailing={chosen?.name ?? t("models.botModelFollowScene")}
				chevron
				onClick={() => onOpenPage?.("default")}
			/>
			<ListRow
				title={t("models.botModelAllowed")}
				trailing={allowed ? t("models.modelCount", { count: allowed.length }) : t("models.botModelAll")}
				chevron
				onClick={() => onOpenPage?.("allowed")}
			/>
		</ListGroup>
	);
}
