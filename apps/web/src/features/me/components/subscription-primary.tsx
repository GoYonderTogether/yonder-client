import type { ProviderList } from "@yonder/protocol";
import type { ModelChoice } from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type ChatGptProviderAdapter, chatGptError, testAndPromoteSubscription } from "./chatgpt-provider-settings.ts";

export function subscriptionChoiceId(
	list: ProviderList | undefined,
	adapter: ChatGptProviderAdapter,
	choice: ModelChoice,
) {
	const { modelId, botEndpointId } = choice;
	if (!modelId || !botEndpointId || !adapter.deviceId) return;
	return list?.items.find(
		(row) =>
			row.scope === "user" &&
			row.origin === "device" &&
			row.protocol === "openai-responses" &&
			(row.target?.deviceId ?? row.deviceId) === adapter.deviceId &&
			(row.target?.endpointId ?? row.endpointId) === botEndpointId &&
			row.enabled &&
			row.models.includes(modelId),
	)?.modelChoices?.[modelId];
}

export function SubscriptionPrimaryDialog({
	choice,
	adapter,
	refresh,
	close,
	onSuccess,
}: {
	choice: ModelChoice;
	adapter: ChatGptProviderAdapter;
	refresh: () => Promise<ProviderList | undefined>;
	close: () => void;
	onSuccess: () => void;
}) {
	const { t } = useTranslation();
	const request = useRef<AbortController | null>(null);
	const [progress, setProgress] = useState<string>();
	const [error, setError] = useState<string>();
	useEffect(() => () => request.current?.abort(), []);
	async function confirm() {
		const { accountId, modelId } = choice;
		if (!accountId || !modelId || request.current) return;
		const controller = new AbortController();
		const { signal } = controller;
		request.current = controller;
		setError(undefined);
		setProgress(t("models.chatGpt.testing", { model: choice.name }));
		let syncing = false;
		try {
			await testAndPromoteSubscription(adapter, accountId, modelId, {
				signal,
				expectedGrant: choice.grantedModelId ?? null,
				active: () => !signal.aborted,
				syncing: () => {
					syncing = true;
					setProgress(t("models.chatGpt.syncing"));
				},
			});
			if (signal.aborted) return;
			await refresh();
			if (!signal.aborted) onSuccess();
		} catch (cause) {
			if (signal.aborted) return;
			if (cause instanceof Error && cause.message === "grant_changed") {
				setError(t("models.chatGpt.grantChanged"));
				return;
			}
			const code = chatGptError(cause);
			if (!syncing) {
				setError(t(`models.chatGpt.error.${code ?? "test"}`));
				return;
			}
			// Account order and the explicit chat override are separate writes. Never roll back a concurrent edit.
			const [provider, list] = await Promise.all([adapter.read().catch(() => null), refresh().catch(() => undefined)]);
			if (signal.aborted) return;
			const account = provider?.accounts.find((item) => item.id === accountId);
			if (!account || !list) {
				setError(t("models.chatGpt.primaryUnknown"));
				return;
			}
			if (account.botModel === modelId && account.botEndpointId) {
				const id = subscriptionChoiceId(list, adapter, { ...choice, botEndpointId: account.botEndpointId });
				setError(
					t(
						id && (list.modelOrder?.[0] ?? list.defaultChoice) === id
							? "models.chatGpt.primaryPartial"
							: "models.chatGpt.primaryGranted",
					),
				);
			} else setError(t(`models.chatGpt.error.${code ?? "share"}`));
		} finally {
			request.current = null;
			if (!signal.aborted) setProgress(undefined);
		}
	}
	return (
		<ConfirmDialog
			open
			title={t("models.chatGpt.primaryPrompt", {
				model: choice.name,
				account: choice.providerName ?? t("models.chatGpt.title"),
			})}
			body={
				progress ? (
					<span role="status">{progress}</span>
				) : (
					<>
						{t("models.chatGpt.primaryAccess")}
						{choice.grantedModelId && choice.grantedModelId !== choice.modelId && (
							<p>{t("models.chatGpt.primaryReplace")}</p>
						)}
					</>
				)
			}
			confirmLabel={t("models.chatGpt.primaryActivate")}
			cancelLabel={t("app.cancel")}
			closeLabel={t("app.close")}
			busy={!!progress}
			error={error}
			tone="primary"
			onConfirm={() => void confirm()}
			onCancel={close}
		/>
	);
}
