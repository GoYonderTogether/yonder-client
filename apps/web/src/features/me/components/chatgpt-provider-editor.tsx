import { Button, FormSection, ListGroup, ListRow, SelectField, TextField } from "@yonder/ui-components";
import { ConfirmDialog } from "@yonder/ui-shell";
import type { TFunction } from "i18next";
import { Check, Trash2 } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	type ChatGptAccount,
	type ChatGptProvider,
	type ChatGptProviderAdapter,
	type ChatGptQuota,
	providerDetails,
	selectAccount,
	useChatGptSettings,
} from "./chatgpt-provider-settings.ts";

type Operation = "authorize" | "test" | "models" | "disconnect" | "remove" | "quota";

function errorCode(cause: unknown): string | undefined {
	return typeof cause === "string" ? cause : cause instanceof Error ? cause.message : undefined;
}

export function ChatGptProviderEditor({
	adapter,
	provider,
	onChange,
	onDone,
	onDirtyChange,
}: {
	adapter: ChatGptProviderAdapter;
	provider: ChatGptProvider | null;
	onChange: (next: ChatGptProvider | null) => void;
	onDone: () => void;
	onDirtyChange: ((dirty: boolean) => void) | undefined;
}) {
	const { t } = useTranslation();
	const [pending, setPending] = useState<Operation | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [modelError, setModelError] = useState<{ accountId: string; message: string } | null>(null);
	const [testResult, setTestResult] = useState<string | null>(null);
	/** The subscription's own remaining quota, read on demand; null until asked. */
	const [quota, setQuota] = useState<ChatGptQuota | null>(null);
	const [confirmation, setConfirmation] = useState<
		{ type: "test" | "remove" } | { type: "disconnect"; account: ChatGptAccount } | null
	>(null);
	const active = useRef(true);
	const operation = useRef<Operation | null>(null);
	const requested = useRef(new Set<string>());
	const { draft, setDraft, dirty, persist, accept, waitForSave, saveError } = useChatGptSettings(
		adapter,
		provider,
		onChange,
		active,
	);
	const accounts = provider?.accounts ?? [];
	const selected = accounts.find(({ id }) => id === draft.selectedAccountId);

	useEffect(() => {
		active.current = true;
		return () => {
			active.current = false;
			if (operation.current === "authorize") void adapter.cancel().catch(() => {});
		};
	}, [adapter]);
	useLayoutEffect(() => {
		onDirtyChange?.(dirty || pending === "authorize");
	}, [dirty, onDirtyChange, pending]);
	useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

	async function run<T>(kind: Operation, action: () => Promise<T>, done?: (value: T) => void, accountId?: string) {
		if (operation.current) return;
		operation.current = kind;
		setPending(kind);
		setError(null);
		const report = (code: string) => {
			const message = t(`models.chatGpt.error.${code}`);
			if (accountId) setModelError({ accountId, message });
			else setError(message);
		};
		setTestResult(null);
		try {
			await waitForSave();
			if (!active.current) return;
			const result = await action();
			if (active.current) done?.(result);
			return result;
		} catch (cause) {
			if (!active.current) return;
			const code = errorCode(cause);
			switch (code) {
				case "authorization_cancelled":
				case "cancelled":
					break;
				case "needs_reauth":
				case "usage_limit":
				case "revocation_unconfirmed": {
					const next = await adapter.read().catch(() => undefined);
					if (active.current) {
						if (next) accept(next);
						else if (next === null) onChange(null);
						setConfirmation(null);
						report(code);
					}
					break;
				}
				case "authorization_timeout":
				case "authorization_ineligible":
				case "authorization_scope_denied":
				case "authorization_account_mismatch":
				case "authorization_browser_unavailable":
				case "authorization_code_expired":
				case "refresh_too_early":
				case "too_many_accounts":
				case "invalid_settings":
				case "network_error":
				case "model_unavailable":
					report(code);
					break;
				default:
					report(kind);
			}
		} finally {
			operation.current = null;
			if (active.current) setPending(null);
		}
	}

	function finish() {
		onDirtyChange?.(false);
		onDone();
	}

	async function authorize(accountId?: string) {
		const details = providerDetails(draft);
		if (!details) {
			setError(t("models.chatGpt.error.invalid_settings"));
			return;
		}
		const previous = new Set(accounts.map(({ id }) => id));
		const next = await run(
			"authorize",
			() => adapter.authorize(accountId, details),
			(result) => accept(result, true),
		);
		if (!active.current || !next) return;
		const connected = accountId ?? next.accounts.find(({ id }) => !previous.has(id))?.id ?? next.selectedAccountId;
		if (connected) refreshModels(connected);
	}

	function refreshModels(accountId: string, saved?: Promise<boolean>) {
		if (operation.current) return;
		setModelError(null);
		void run(
			"models",
			async () => {
				if (saved && !(await saved)) return;
				requested.current.add(accountId);
				return adapter.models(accountId);
			},
			(next) => {
				if (next) accept(next);
			},
			accountId,
		);
	}

	const loadMissing = useEffectEvent((accountId: string) => {
		if (!requested.current.has(accountId)) refreshModels(accountId);
	});
	const missing =
		selected &&
		selected.status !== "needs_reauth" &&
		selected.models.length === 0 &&
		selected.id === provider?.selectedAccountId
			? selected.id
			: null;
	useEffect(() => {
		if (!pending && missing) loadMissing(missing);
	}, [missing, pending]);

	const busy = pending !== null;
	const authorizationPending = pending === "authorize";
	const catalogError = selected?.id === modelError?.accountId ? modelError?.message : undefined;
	const loadingModels = pending === "models" || (!!missing && !requested.current.has(missing));
	const confirmationTitle =
		confirmation?.type === "disconnect"
			? t("models.chatGpt.disconnectConfirm", { account: confirmation.account.email ?? t("models.chatGpt.account") })
			: confirmation?.type === "remove"
				? t("models.deleteConfirm", { name: provider?.name ?? draft.name })
				: t("models.tryTitle");
	const feedback = error ? (
		<span role="alert" className="text-[var(--color-danger)]">
			{error}
		</span>
	) : undefined;

	return (
		<form
			className="flex flex-col gap-[var(--spacing-4)]"
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				void persist(draft);
			}}
		>
			<FormSection
				footer={
					saveError ? (
						<span role="alert" className="text-[var(--color-danger)]">
							{t(`models.chatGpt.error.${saveError}`)}
							{saveError === "save" ? (
								<Button variant="link" size="sm" disabled={busy} onClick={() => void persist(draft)}>
									{t("app.retry")}
								</Button>
							) : null}
						</span>
					) : undefined
				}
			>
				<div className="grid gap-[var(--spacing-2)] sm:grid-cols-2">
					<TextField
						label={t("models.name")}
						value={draft.name}
						onChange={(event) => setDraft({ ...draft, name: event.target.value })}
						onBlur={() => void persist(draft)}
						required
						requiredMark
						disabled={busy}
					/>
					<TextField
						label={t("models.note")}
						value={draft.note ?? ""}
						onChange={(event) => setDraft({ ...draft, note: event.target.value || null })}
						onBlur={() => void persist(draft)}
						disabled={busy}
					/>
				</div>
				<div className="flex justify-between gap-[var(--spacing-2)] text-body">
					<span>{t("models.location")}</span>
					<span className="text-[var(--color-text-tertiary)]">{t("models.chatGpt.local")}</span>
				</div>
			</FormSection>
			<ListGroup
				title={t("models.chatGpt.title")}
				footer={
					accounts.length ? (
						<Button
							variant="link"
							size="sm"
							disabled={busy || !selected}
							onClick={() => selected && void run("quota", () => adapter.quota(selected.id), setQuota)}
						>
							{quota ? quotaLine(quota, t) : t("models.chatGpt.viewUsage")}
						</Button>
					) : undefined
				}
			>
				{accounts.map((account) => (
					<ListRow
						key={account.id}
						title={account.email ?? t("models.chatGpt.account")}
						trailing={
							<span className="inline-flex items-center gap-[var(--spacing-2)]">
								{t(`models.chatGpt.status.${account.status}`)}
								{selected?.id === account.id ? <Check size={16} aria-hidden="true" /> : null}
							</span>
						}
						selected={selected?.id === account.id}
						disabled={busy}
						onClick={() => {
							if (account.status === "needs_reauth") void authorize(account.id);
							else if (selected?.id !== account.id) {
								const saved = persist(selectAccount(draft, account));
								refreshModels(account.id, saved);
							}
						}}
						actions={[
							{
								label: t("models.chatGpt.disconnect"),
								icon: <Trash2 size={16} />,
								tone: "danger",
								disabled: busy,
								onSelect: () => setConfirmation({ type: "disconnect", account }),
							},
						]}
					/>
				))}
				<ListRow
					title={t(
						authorizationPending ? "app.cancel" : accounts.length ? "models.chatGpt.add" : "models.chatGpt.continue",
					)}
					subtitle={authorizationPending ? t("models.chatGpt.waiting") : undefined}
					tone="accent"
					disabled={busy && !authorizationPending}
					onClick={() => {
						if (authorizationPending) void adapter.cancel().catch(() => {});
						else void authorize();
					}}
				/>
			</ListGroup>
			{selected && (selected.models.length > 0 || selected.status !== "needs_reauth") ? (
				<FormSection
					title={selected.models.length ? undefined : t("models.modelsTitle")}
					footer={testResult ? <span role="status">{testResult}</span> : undefined}
				>
					{selected.models.length > 0 ? (
						<>
							<SelectField
								label={t("models.modelsTitle")}
								value={draft.selectedModel ?? ""}
								options={selected.models.map(({ id, label }) => ({ value: id, label }))}
								disabled={busy}
								onChange={(model) => {
									void persist({ ...draft, selectedModel: model });
									setTestResult(null);
								}}
							/>
							<div>
								<Button
									variant="secondary"
									size="sm"
									loading={pending === "test"}
									disabled={busy || !draft.selectedModel || selected.status === "needs_reauth"}
									onClick={() => setConfirmation({ type: "test" })}
								>
									{t("models.tryTitle")}
								</Button>
							</div>
						</>
					) : null}
					{selected.status !== "needs_reauth" && (catalogError || !selected.models.length) ? (
						loadingModels ? (
							<span role="status">{t("app.loading")}</span>
						) : (
							<div className="flex flex-wrap items-center gap-[var(--spacing-2)]">
								<span role={catalogError ? "alert" : "status"}>{catalogError ?? t("models.noModels")}</span>
								<Button variant="link" size="sm" disabled={busy} onClick={() => refreshModels(selected.id)}>
									{t("app.retry")}
								</Button>
							</div>
						)
					) : null}
				</FormSection>
			) : null}
			{feedback}
			{provider?.saved ? (
				<ListGroup>
					<ListRow
						title={t("models.delete")}
						tone="danger"
						disabled={busy}
						onClick={() => setConfirmation({ type: "remove" })}
					/>
				</ListGroup>
			) : null}
			{confirmation ? (
				<ConfirmDialog
					open
					title={confirmationTitle}
					body={t(
						confirmation.type === "disconnect"
							? "models.chatGpt.disconnectBody"
							: confirmation.type === "remove"
								? "models.chatGpt.deleteBody"
								: "models.testCosts",
					)}
					confirmLabel={t(
						confirmation.type === "disconnect"
							? "models.chatGpt.disconnect"
							: confirmation.type === "remove"
								? "models.delete"
								: "models.tryTitle",
					)}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					tone={confirmation.type === "test" ? "primary" : "danger"}
					onCancel={() => setConfirmation(null)}
					onConfirm={() => {
						setConfirmation(null);
						if (confirmation.type === "disconnect") {
							requested.current.delete(confirmation.account.id);
							void run("disconnect", () => adapter.disconnect(confirmation.account.id), accept);
						} else if (confirmation.type === "remove") {
							void run("remove", adapter.remove, () => {
								onChange(null);
								finish();
							});
						} else if (selected && draft.selectedModel) {
							const model = draft.selectedModel;
							void run(
								"test",
								async () => {
									const result = await adapter.test(selected.id, model);
									const next = await adapter.read().catch(() => null);
									return { result, next };
								},
								({ result, next }) => {
									if (next) accept(next);
									setTestResult(result.text);
								},
							);
						}
					}}
				/>
			) : null}
		</form>
	);
}

/** The quota as one line: the tightest window first, then a credit balance when there is one. */
function quotaLine(quota: ChatGptQuota, t: TFunction): string {
	const tightest = [...quota.windows].sort((left, right) => right.usedPercent - left.usedPercent)[0];
	const parts: string[] = [];
	if (tightest) {
		const hours = Math.max(1, Math.round(tightest.windowSeconds / 3600));
		parts.push(t("models.chatGpt.quotaWindow", { hours, percent: Math.round(tightest.usedPercent) }));
	}
	if (quota.unlimited) parts.push(t("models.chatGpt.quotaUnlimited"));
	else if (typeof quota.credits === "number") parts.push(t("models.chatGpt.quotaCredits", { credits: quota.credits }));
	return parts.length ? parts.join(" · ") : t("models.chatGpt.quotaEmpty");
}
