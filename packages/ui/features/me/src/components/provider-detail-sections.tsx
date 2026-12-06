import type { Provider, ProviderReference, ProviderReferencesResponse, ProviderTestResult } from "@yonder/protocol";
import { Button, EmptyState, FormSection, ListGroup, ListValue } from "@yonder/ui-components";
import { ApiError, useProviderReferences, useProviderTest } from "@yonder/ui-data";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";

/** One reference as a line: what kind of place, and its own name. */
export function referenceLine(reference: ProviderReference, t: TFunction): string {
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
export function referenceLinesOf(references: ProviderReferencesResponse["references"]): ProviderReference[] {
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
 * JSON string of the same three lists the read-only section shows; anything it omitted is read from
 * the references endpoint instead.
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

/** Whether the server's grouped lists hold anything at all. */
export function referencesHasItems(references: ProviderReferencesResponse["references"] | undefined): boolean {
	if (!references) return false;
	return Boolean(
		references.global || references.scenes.length || references.bots.length || references.taskSessions.length,
	);
}

/**
 * 「试一下」: one real sentence through this saved provider. Success names the model and how soon the
 * first token came back; a failure shows the upstream's own status and body, in the danger colour,
 * with no friendlier substitute. Only a saved provider can be tried, so the server has the key.
 */
export function ProviderTryOut({ provider }: { provider: Provider }) {
	const { t } = useTranslation();
	const test = useProviderTest();
	const [result, setResult] = useState<ProviderTestResult | null>(null);
	const failed = result !== null && !result.ok;
	const footer =
		result === null ? undefined : failed ? (
			<span role="alert" className="text-[var(--color-danger)]">
				{/* A null status means nothing upstream answered; the body alone is all the server has to say. */}
				{result.error === undefined ? t("models.testFailed") : null}
				{result.error && result.error.status !== null ? t("models.tryStatus", { status: result.error.status }) : null}
				{result.error?.body ? (
					<span className="mt-[var(--spacing-1)] block break-words whitespace-pre-wrap">{result.error.body}</span>
				) : null}
			</span>
		) : (
			<span role="status">{t("models.trySucceeded", { model: result.model, ms: result.firstTokenMs ?? 0 })}</span>
		);
	return (
		<FormSection title={t("models.tryTitle")} footer={footer}>
			<div>
				<Button
					variant="secondary"
					size="sm"
					loading={test.isPending}
					disabled={test.isPending}
					onClick={() => {
						setResult(null);
						test.mutate(
							{ id: provider.id, ...(provider.defaultModel ? { model: provider.defaultModel } : {}) },
							{
								onSuccess: (answer) => setResult(answer),
								onError: (cause) =>
									// A rejected request (device offline, network) has no upstream body; the model it
									// would have tried still names what failed.
									setResult({
										ok: false,
										model: provider.defaultModel ?? "",
										firstTokenMs: null,
										...(cause instanceof ApiError && typeof cause.details?.status === "number"
											? { error: { status: cause.details.status as number, body: String(cause.details.body ?? "") } }
											: {}),
									}),
							},
						);
					}}
				>
					{test.isPending ? t("models.tryRunning") : t("models.tryTitle")}
				</Button>
			</div>
		</FormSection>
	);
}

/**
 * 「被这些场景用着」: a read-only list of every place that answers with this provider, so deleting it
 * is a decision made with the consequences in view. The server refuses a delete while any remain.
 */
export function ProviderReferences({ provider }: { provider: Provider }) {
	const { t } = useTranslation();
	// A saved provider id is `prv_…`; the add/duplicate form has none yet, so nothing is requested.
	const references = useProviderReferences(provider.id.startsWith("prv") ? provider.id : null);
	return (
		<ListGroup
			title={t("models.referencesTitle")}
			footer={
				references.isError ? (
					<span role="alert" className="text-[var(--color-danger)]">
						{t("app.loadFailed")}
					</span>
				) : undefined
			}
		>
			{references.isLoading ? (
				<ListValue title={t("app.loading")} value="" />
			) : references.isError ? (
				<ListValue title={t("app.loadFailed")} value={t("app.retry")} />
			) : references.data && referencesHasItems(references.data.references) ? (
				referenceLinesOf(references.data.references).map((reference) => (
					<ListValue
						key={`${reference.kind}-${reference.kind === "scene" ? reference.scene : "id" in reference ? reference.id : ""}`}
						title={referenceLine(reference, t)}
						value={t("models.inUse")}
					/>
				))
			) : (
				<EmptyState variant="inline" as="li" title={t("models.referencesEmpty")} />
			)}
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
	return (
		<div role="alert" className="flex flex-col gap-[var(--spacing-2)]">
			<p className="text-caption text-[var(--color-danger)]">{t("models.deleteBlocked")}</p>
			{lines.length ? (
				<ListGroup>
					{lines.map((line) => (
						<ListValue key={line} title={line} value={t("models.inUse")} />
					))}
				</ListGroup>
			) : (
				<ProviderReferences provider={provider} />
			)}
			<div>
				<Button variant="secondary" size="sm" onClick={onClose}>
					{t("app.close")}
				</Button>
			</div>
		</div>
	);
}
