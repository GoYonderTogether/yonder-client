import type { Provider, ProviderReference, ProviderReferencesResponse } from "@yonder/protocol";
import { EmptyState, ListGroup, ListValue } from "@yonder/ui-components";
import { ApiError, useProviderReferences } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

/** One reference as a line: what kind of place, and its own name. */
function referenceLine(reference: ProviderReference, t: TFunction): string {
	switch (reference.kind) {
		case "global":
			return t("models.fallbackTitle");
		case "scene":
			return t("models.referenceScene", { name: t(`models.scene.${reference.scene}`) });
		case "bot":
			return t("models.referenceBot", { name: reference.name });
		default:
			return t("models.referenceTask", { title: reference.title });
	}
}

/**
 * The server's grouped reference lists as one flat list of lines, in the order a person reads them:
 * scenes, then Bots, then task sessions. A task session with no title is named by its id, because a
 * blank line would hide which one it is.
 */
function referenceLinesOf(references: ProviderReferencesResponse["references"]): ProviderReference[] {
	return [
		...(references.global ? [{ kind: "global" as const }] : []),
		...references.scenes.map((scene): ProviderReference => ({ kind: "scene", scene })),
		...references.bots.map((bot): ProviderReference => ({ kind: "bot", id: bot.id, name: bot.name })),
		...references.taskSessions.map(
			(session): ProviderReference => ({ kind: "task", id: session.id, title: session.title ?? session.id }),
		),
	];
}

/**
 * The references a refused delete carries, as lines. The server sends them in `details.reason` as a
 * JSON string. Only a conflict with no lines needs a separate references request.
 */
export function conflictLines(cause: unknown, t: TFunction): string[] {
	if (!(cause instanceof ApiError) || cause.status !== 409) return [];
	const references = referencesFrom(cause.details);
	return references ? referenceLinesOf(references).map((line) => referenceLine(line, t)) : [];
}

/**
 * The reference lists in an error body, whether they arrived as the reason string the server sends
 * or, from an older shape, as an object. Null when the body carries none.
 */
function referencesFrom(details: Record<string, unknown> | undefined): ProviderReferencesResponse["references"] | null {
	if (!details) return null;
	const direct = details.references;
	if (direct && typeof direct === "object" && !Array.isArray(direct)) {
		return direct as ProviderReferencesResponse["references"];
	}
	if (typeof details.reason !== "string") return null;
	try {
		const parsed: unknown = JSON.parse(details.reason);
		if (parsed && typeof parsed === "object" && "scenes" in parsed && "bots" in parsed && "taskSessions" in parsed) {
			return parsed as ProviderReferencesResponse["references"];
		}
	} catch {
		// A reason that is not JSON names no references; the caller reads them from the endpoint.
	}
	return null;
}

/**
 * One sentence for a failed delete. A 409 with references means sites still use the provider; a 409
 * without means it is the account's fallback model; anything else is the plain failure.
 */
export function deleteErrorMessage(cause: unknown, t: TFunction): string {
	if (cause instanceof ApiError && cause.status === 409) {
		return referencesFrom(cause.details) ? t("models.deleteBlocked") : t("models.cannotDeleteDefault");
	}
	return t("models.saveFailed");
}

/** Only mounted for an incomplete delete conflict. Opening the editor never fetches references. */
function ConflictReferences({ provider }: { provider: Provider }) {
	const { t } = useTranslation();
	const references = useProviderReferences(provider.id);
	if (references.isLoading) return <p>{t("app.loading")}</p>;
	if (references.isError) return <p>{t("app.loadFailed")}</p>;
	const lines = references.data ? referenceLinesOf(references.data.references) : [];
	if (!lines.length) return <EmptyState variant="inline" title={t("models.referencesEmpty")} />;
	return (
		<ListGroup>
			{lines.map((reference) => (
				<ListValue
					key={`${reference.kind}-${reference.kind === "scene" ? reference.scene : "id" in reference ? reference.id : ""}`}
					title={referenceLine(reference, t)}
					value={t("models.inUse")}
				/>
			))}
		</ListGroup>
	);
}

/**
 * A delete the server refused: the places still using this provider, listed as they are, with the
 * one sentence saying why it could not be deleted. The lines the 409 carried are shown when there
 * are any; otherwise the same read-only list is read from the references endpoint, so the person
 * never gets a refusal with nothing under it.
 */
export function ProviderDeleteConflict({
	provider,
	lines,
	onClose,
}: {
	provider: Provider;
	lines: readonly string[];
	onClose: () => void;
}) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	return (
		<Overlay
			open
			onClose={onClose}
			title={provider.name}
			mode={mode}
			mobilePresentation="sheet"
			closeLabel={t("app.close")}
		>
			<div role="alert" className="flex flex-col gap-[var(--spacing-3)] px-[var(--spacing-5)] pb-[var(--spacing-5)]">
				<p className="text-caption text-[var(--color-danger)]">{t("models.deleteBlocked")}</p>
				{lines.length ? (
					<ListGroup>
						{lines.map((line) => (
							<ListValue key={line} title={line} value={t("models.inUse")} />
						))}
					</ListGroup>
				) : (
					<ConflictReferences provider={provider} />
				)}
			</div>
		</Overlay>
	);
}
