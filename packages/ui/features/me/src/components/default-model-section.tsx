import { ListGroup, ListOption } from "@yonder/ui-components";
import { defaultChoiceId, modelChoices, useProviderActions, useProviders } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";

/**
 * The account's fallback model: what every scene answers with unless that scene (or a Bot, or a
 * task session) names its own. The sentence above the list says the current state in one line, so
 * an account that has configured nothing reads as "every scene uses the official model" rather
 * than as a setting left to fill in.
 *
 * The list holds the platform's models and the person's own providers, in that order; picking one
 * saves at once. It never shows a vendor or a model id for a platform model — the server's display
 * name is the name.
 */
export function FallbackModelSection() {
	const { t } = useTranslation();
	const providers = useProviders();
	const actions = useProviderActions();
	const choices = modelChoices(providers.data);
	const current = defaultChoiceId(providers.data);
	const chosen = choices.find((choice) => choice.id === current);
	const saved = actions.setDefault.isSuccess && !actions.setDefault.isPending;
	const status =
		chosen && chosen.source !== "platform"
			? t("models.fallbackIs", { name: chosen.name })
			: t("models.fallbackAllOfficial");
	return (
		<div className="flex flex-col gap-[var(--spacing-2)]">
			<p className="text-caption text-[var(--color-text-secondary)]">{status}</p>
			<ListGroup
				title={t("models.fallbackTitle")}
				footer={
					actions.setDefault.isError ? (
						<span role="alert" className="text-[var(--color-danger)]">
							{t("models.saveFailed")}
						</span>
					) : saved ? (
						<span role="status">{t("models.saved")}</span>
					) : undefined
				}
			>
				{choices.map((choice) => (
					<ListOption
						key={choice.id}
						name="fallback-model"
						value={choice.id}
						title={choice.name}
						subtitle={choice.deviceName ? t("models.viaDevice", { device: choice.deviceName }) : undefined}
						checked={current === choice.id}
						disabled={!choice.usable || actions.setDefault.isPending}
						onSelect={() => actions.setDefault.mutate(choice.id)}
					/>
				))}
			</ListGroup>
		</div>
	);
}
