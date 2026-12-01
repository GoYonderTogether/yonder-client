import { Button, FormFooter, FormSection, ListGroup, ListRow, SelectField, TextField } from "@yonder/ui-components";
import { ConfirmDialog } from "@yonder/ui-shell";
import { Check, ExternalLink, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

interface ChatGptAccount {
	id: string;
	email: string | null;
	status: "connected" | "needs_reauth" | "usage_limit";
	models: { id: string; label: string }[];
}

interface ChatGptSettings {
	name: string;
	note: string | null;
	selectedAccountId: string | null;
	selectedModel: string | null;
}

export interface ChatGptProvider extends ChatGptSettings {
	saved: boolean;
	accounts: ChatGptAccount[];
}

export interface ChatGptProviderAdapter {
	scope: string;
	read(): Promise<ChatGptProvider | null>;
	subscribe(onChanged: () => void): () => void;
	authorize(accountId?: string): Promise<ChatGptProvider>;
	cancel(): Promise<void>;
	save(settings: ChatGptSettings): Promise<ChatGptProvider>;
	disconnect(accountId: string): Promise<ChatGptProvider>;
	test(accountId: string, model: string): Promise<{ text: string }>;
	models(accountId: string): Promise<ChatGptProvider>;
	remove(): Promise<void>;
	openUsage(): Promise<void>;
}

function settings(provider: ChatGptProvider | null): ChatGptSettings {
	return {
		name: provider?.name ?? "OpenAI",
		note: provider?.note ?? null,
		selectedAccountId: provider?.selectedAccountId ?? null,
		selectedModel: provider?.selectedModel ?? null,
	};
}

function selectAccount(draft: ChatGptSettings, account: ChatGptAccount | undefined): ChatGptSettings {
	return {
		...draft,
		selectedAccountId: account?.id ?? null,
		selectedModel: account?.models.find(({ id }) => id === draft.selectedModel)?.id ?? account?.models[0]?.id ?? null,
	};
}

type Operation = "authorize" | "save" | "test" | "models" | "disconnect" | "remove" | "openUsage";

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
	const [draft, setDraft] = useState(() => settings(provider));
	const [pending, setPending] = useState<Operation | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [testResult, setTestResult] = useState<string | null>(null);
	const [confirmation, setConfirmation] = useState<
		{ type: "test" | "remove" } | { type: "disconnect"; account: ChatGptAccount } | null
	>(null);
	const active = useRef(true);
	const operation = useRef<Operation | null>(null);
	const accounts = provider?.accounts ?? [];
	const selected = accounts.find(({ id }) => id === draft.selectedAccountId);
	const dirty = JSON.stringify(draft) !== JSON.stringify(settings(provider));
	const cannotSave = !draft.name.trim() || !selected || (!dirty && !!provider?.saved);

	useEffect(() => {
		active.current = true;
		return () => {
			active.current = false;
			if (operation.current === "authorize") void adapter.cancel().catch(() => {});
		};
	}, [adapter]);
	useEffect(() => {
		onDirtyChange?.(dirty || pending === "authorize");
	}, [dirty, onDirtyChange, pending]);
	useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

	function update(next: ChatGptProvider) {
		onChange(next);
		setDraft((previous) =>
			selectAccount(
				previous,
				next.accounts.find(({ id }) => id === previous.selectedAccountId) ??
					next.accounts.find(({ id }) => id === next.selectedAccountId),
			),
		);
	}

	async function run<T>(kind: Operation, action: () => Promise<T>, done?: (value: T) => void) {
		if (operation.current) return;
		operation.current = kind;
		setPending(kind);
		setError(null);
		if (kind !== "openUsage") setTestResult(null);
		try {
			const result = await action();
			if (active.current) done?.(result);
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
						if (next) update(next);
						else if (next === null) onChange(null);
						setConfirmation(null);
						setError(t(`models.chatGpt.error.${code}`));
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
					setError(t(`models.chatGpt.error.${code}`));
					break;
				default:
					setError(t(`models.chatGpt.error.${kind}`));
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

	function authorize(accountId?: string) {
		void run("authorize", () => adapter.authorize(accountId), update);
	}

	function refreshModels(accountId: string) {
		void run("models", () => adapter.models(accountId), update);
	}

	const busy = pending !== null;
	const authorizationPending = pending === "authorize";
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
			onSubmit={(event) => {
				event.preventDefault();
				if (cannotSave) return;
				void run(
					"save",
					() => adapter.save({ ...draft, name: draft.name.trim(), note: draft.note?.trim() || null }),
					(value) => {
						onChange(value);
						finish();
					},
				);
			}}
		>
			<FormSection>
				<div className="grid gap-[var(--spacing-2)] sm:grid-cols-2">
					<TextField
						label={t("models.name")}
						value={draft.name}
						onChange={(event) => setDraft({ ...draft, name: event.target.value })}
						required
						requiredMark
						disabled={busy}
					/>
					<TextField
						label={t("models.note")}
						value={draft.note ?? ""}
						onChange={(event) => setDraft({ ...draft, note: event.target.value || null })}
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
						<Button variant="link" size="sm" disabled={busy} onClick={() => void run("openUsage", adapter.openUsage)}>
							{t("models.chatGpt.viewUsage")} <ExternalLink size={12} aria-hidden="true" />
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
							if (account.status === "needs_reauth") authorize(account.id);
							else {
								setDraft(selectAccount(draft, account));
								setError(null);
								setTestResult(null);
								if (selected?.id !== account.id) refreshModels(account.id);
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
						else authorize();
					}}
				/>
			</ListGroup>
			{selected && selected.models.length > 0 ? (
				<FormSection footer={testResult ? <span role="status">{testResult}</span> : undefined}>
					<SelectField
						label={t("models.modelsTitle")}
						value={draft.selectedModel ?? ""}
						options={selected.models.map(({ id, label }) => ({ value: id, label }))}
						disabled={busy}
						onChange={(model) => {
							setDraft({ ...draft, selectedModel: model });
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
				</FormSection>
			) : selected && selected.status !== "needs_reauth" ? (
				<FormSection>
					<div>
						<Button
							variant="secondary"
							size="sm"
							loading={pending === "models"}
							disabled={busy}
							onClick={() => refreshModels(selected.id)}
						>
							{t("models.fetchModels")}
						</Button>
					</div>
				</FormSection>
			) : null}
			{feedback}
			<FormFooter>
				<Button type="submit" variant="primary" disabled={busy || cannotSave} loading={pending === "save"}>
					{t("app.save")}
				</Button>
			</FormFooter>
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
							void run("disconnect", () => adapter.disconnect(confirmation.account.id), update);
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
									if (next) update(next);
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
