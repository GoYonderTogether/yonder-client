import { MODEL_SCENES } from "@yonder/protocol";
import { ListGroup, ListRow } from "@yonder/ui-components";
import { modelChoices, sceneOf, useProviders, useSceneModels } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";
import { sceneModelName } from "./scene-model.ts";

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
