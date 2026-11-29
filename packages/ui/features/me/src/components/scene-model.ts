import { MODEL_SCENES, type Scene, type SceneModel } from "@yonder/protocol";
import type { ModelChoice } from "@yonder/ui-data";
import type { TFunction } from "i18next";

/** Who pays, as one of the three words the row shows. */
export type ScenePayerWord = "key" | "platform" | "quota";

/**
 * A scene an own provider answers is paid with the person's key — whether the scene chose it or is
 * following a fallback that is now that provider; a platform model is paid from the platform pool or
 * from the person's quota, as the scene records. The list decides what is "own": the server's
 * `items` holds only the person's providers, so anything found there with a provider id is theirs.
 */
export function scenePayerWord(scene: SceneModel, choices: readonly ModelChoice[]): ScenePayerWord {
	const answering = choices.find((choice) => choice.id === scene.effective.providerId);
	if (answering && answering.source !== "platform") return "key";
	return scene.effective.payer === "quota" ? "quota" : "platform";
}

/**
 * The row's second line: the model an answer uses, then who pays for it. The name comes from the
 * person's own list so an own provider is named as they named it; a platform model keeps the
 * server's display name, and no vendor or model id is invented here.
 */
export function sceneSubtitle(scene: SceneModel, choices: readonly ModelChoice[], t: TFunction): string {
	const modelName =
		choices.find((choice) => choice.id === scene.choice)?.name ??
		choices.find((choice) => choice.id === scene.effective.providerId)?.name ??
		scene.effective.model;
	return `${modelName} · ${t(`models.paidBy.${scenePayerWord(scene, choices)}`)}`;
}

/** A path segment such as `scene-memory`, back to one of the five scenes. */
export function parseScenePage(page: string | null): Scene | null {
	if (!page?.startsWith("scene-")) return null;
	const scene = page.slice(6);
	return MODEL_SCENES.find((entry) => entry === scene) ?? null;
}

/** The radio list's checked value: null means following the fallback, its own `""` row. */
export function sceneRadioValue(scene: SceneModel): string {
	return scene.choice ?? "";
}

/** Only the memory and proactive scenes take a payer choice; the other three keep their own pool. */
export function sceneHasPayer(scene: Scene): boolean {
	return scene === "memory" || scene === "proactive";
}

/** A scene that answers with an own provider shows its key instead of a payer choice. */
export function sceneUsesOwnKey(scene: SceneModel, choices: readonly ModelChoice[]): boolean {
	return scenePayerWord(scene, choices) === "key";
}
