import { Button, cn, FormSection, ListGroup, ListRow, SelectField, Switch, TextField } from "@yonder/ui-components";
import { ConfirmDialog } from "@yonder/ui-shell";
import { Check, Trash2 } from "lucide-react";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	type ChatGptAccount,
	type ChatGptProvider,
	type ChatGptProviderAdapter,
	chatGptError,
	providerDetails,
	selectAccount,
	useChatGptSettings,
} from "./chatgpt-provider-settings.ts";
import { ChatGptProxy } from "./chatgpt-proxy.tsx";
import { ChatGptQuotaButton } from "./chatgpt-quota.tsx";

type Operation = "effort" | "primary" | "share" | "authorize" | "test" | "models" | "disconnect" | "remove";

function accountLabel(email: string) {
	const at = email.lastIndexOf("@");
	return at < 1 ? (
		email
	) : (
		<>
			{email.slice(0, at)}
			<wbr />
			{email.slice(at)}
		</>
	);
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
	const shareId = useId();
	const [proxyDirty, setProxyDirty] = useState(false);
	const [pending, setPending] = useState<Operation | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [modelError, setModelError] = useState<{ accountId: string; message: string } | null>(null);
	const [progress, setProgress] = useState<string | null>(null);
	const [testResult, setTestResult] = useState<string | null>(null);

	const [confirmation, setConfirmation] = useState<
		{ type: "primary" | "test" | "remove" } | { type: "disconnect"; account: ChatGptAccount } | null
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
	const catalogModel = selected?.models.find((item) => item.id === draft.selectedModel);
	const efforts = catalogModel?.efforts ?? [];
	const effort = catalogModel && selected?.modelEfforts?.[catalogModel.id];
	const setEffort = adapter.setEffort;

	useEffect(() => {
		active.current = true;
		return () => {
			active.current = false;
			if (operation.current === "authorize") void adapter.cancel().catch(() => {});
		};
	}, [adapter]);
	useLayoutEffect(() => {
		onDirtyChange?.(dirty || proxyDirty || pending === "authorize");
	}, [dirty, proxyDirty, onDirtyChange, pending]);
	useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

	async function run<T>(kind: Operation, action: () => Promise<T>, done?: (value: T) => void, accountId?: string) {
		if (operation.current) return;
		operation.current = kind;
		setPending(kind);
		setError(null);
		const report = (code: string) => {
			const message = t(`models.chatGpt.error.${code}`);
			if (accountId && code !== "needs_reauth") setModelError({ accountId, message });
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
			const code = chatGptError(cause);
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
				default:
					report(code ?? (cause === "test" ? "test" : kind));
			}
		} finally {
			if (active.current) setProgress(null);
			operation.current = null;
			if (active.current) setPending(null);
		}
	}

	function share(model: string | null) {
		const update = adapter.share;
		if (!selected || !update) return;
		void run(
			"share",
			async () => {
				if (model && !(await persist(draft))) return;
				return update(selected.id, model);
			},
			(next) => {
				if (next) accept(next);
			},
		);
	}

	function makePrimary(account: ChatGptAccount, model: string) {
		const { share: grant, makePrimary: configure } = adapter;
		if (!grant || !configure) return;
		void run(
			"primary",
			async () => {
				if (!(await persist(draft))) return;
				setProgress(t("models.chatGpt.testing", { model }));
				const result = await adapter.test(account.id, model).catch((cause) => {
					throw chatGptError(cause) ?? "test";
				});
				if (!result.text.trim()) throw "invalid_response";
				if (!active.current) return;
				setProgress(t("models.chatGpt.syncing"));
				const next = await grant(account.id, model);
				if (!active.current) return;
				accept(next);
				await configure(account.id, model);
				return true;
			},
			(ok) => {
				if (ok) setTestResult(t("models.chatGpt.done", { model }));
			},
		);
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
		if (!pending && !proxyDirty && missing) loadMissing(missing);
	}, [missing, pending, proxyDirty]);

	const busy = pending !== null || proxyDirty;
	const authorizationPending = pending === "authorize";
	const catalogError = selected?.id === modelError?.accountId ? modelError?.message : undefined;
	const loadingModels = pending === "models" || (!!missing && !requested.current.has(missing));
	const confirmationTitle =
		confirmation?.type === "disconnect"
			? t("models.chatGpt.disconnectConfirm", { account: confirmation.account.email ?? t("models.chatGpt.account") })
			: confirmation?.type === "remove"
				? t("models.deleteConfirm", { name: provider?.name ?? draft.name })
				: confirmation?.type === "primary"
					? t("models.chatGpt.primary")
					: t("models.tryTitle");
	const notice = error ?? (catalogError ? null : modelError?.message);
	const feedback = notice ? (
		<span role="alert" className="text-[var(--color-danger)]">
			{notice}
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
				inline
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
				<TextField
					inline
					label={t("models.name")}
					value={draft.name}
					onChange={(event) => setDraft({ ...draft, name: event.target.value })}
					onBlur={() => void persist(draft)}
					required
					requiredMark
					disabled={busy}
				/>
				<TextField
					inline
					label={t("models.note")}
					value={draft.note ?? ""}
					onChange={(event) => setDraft({ ...draft, note: event.target.value || null })}
					onBlur={() => void persist(draft)}
					disabled={pending !== null}
				/>
				{adapter.proxy ? (
					<ChatGptProxy
						key={adapter.scope}
						proxy={adapter.proxy}
						subscribe={adapter.subscribe}
						disabled={pending !== null}
						onDirtyChange={setProxyDirty}
						onSaved={() => {
							setError(null);
							setTestResult(null);
							if (selected && (catalogError || missing)) refreshModels(selected.id);
						}}
					/>
				) : null}
			</FormSection>
			{!accounts.length ? <p className="text-body">{t("models.chatGpt.intro")}</p> : null}
			<ListGroup title={`${t("models.chatGpt.title")} · ${t("models.chatGpt.local")}`}>
				{accounts.map((account, index) => {
					const row = (summary?: React.ReactNode, refresh?: React.ReactNode) => (
						<ListRow
							key={account.id}
							selected={selected?.id === account.id}
							endAction={refresh}
							wrapTitle
							title={
								<span
									className="line-clamp-2 whitespace-normal text-start [overflow-wrap:anywhere]"
									title={account.email ?? undefined}
								>
									{account.email ? accountLabel(account.email) : t("models.chatGpt.account")}
								</span>
							}
							subtitle={
								account.status !== "connected" || account.botModel ? (
									<span className="flex gap-[var(--spacing-2)]">
										{account.status !== "connected" ? (
											<span>{t(`models.chatGpt.status.${account.status}`)}</span>
										) : null}
										{account.botModel ? (
											<span className="truncate">
												{t("models.chatGpt.sharedModel", { number: index + 1, model: account.botModel })}
											</span>
										) : null}
									</span>
								) : undefined
							}
							trailing={
								<span
									className={cn("flex items-center gap-[var(--spacing-1)]", !!summary && "w-28 max-w-full sm:w-52")}
								>
									{account.status === "connected" ? (
										<span className="sr-only">{t("models.chatGpt.status.connected")}</span>
									) : null}
									<Check
										className={cn("shrink-0 text-[var(--color-accent)]", selected?.id !== account.id && "invisible")}
										size={16}
										aria-hidden="true"
									/>
									{summary}
								</span>
							}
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
					);
					return account.status === "needs_reauth" ? (
						row()
					) : (
						<ChatGptQuotaButton
							key={account.id}
							adapter={adapter}
							accountId={account.id}
							disabled={busy}
							renderRow={row}
						/>
					);
				})}
				<ListRow
					title={t(
						authorizationPending ? "app.cancel" : accounts.length ? "models.chatGpt.add" : "models.chatGpt.continue",
					)}
					subtitle={authorizationPending ? t("models.chatGpt.waiting") : undefined}
					tone={proxyDirty ? "default" : "accent"}
					disabled={busy && !authorizationPending}
					onClick={() => {
						if (authorizationPending) void adapter.cancel().catch(() => {});
						else void authorize();
					}}
				/>
			</ListGroup>
			{selected && selected.status !== "needs_reauth" ? (
				<FormSection
					inline
					title={selected.models.length ? undefined : t("models.modelsTitle")}
					footer={progress || testResult ? <span role="status">{progress ?? testResult}</span> : undefined}
				>
					{loadingModels ? (
						<span
							role="status"
							className="flex min-h-[var(--control-md)] items-center text-caption text-[var(--color-text-secondary)]"
						>
							{t("models.chatGpt.loading")}
						</span>
					) : selected.models.length && !catalogError ? (
						<div className="flex min-h-[var(--control-md)] items-center justify-between gap-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
							<span role="status">{t("models.chatGpt.loaded", { count: selected.models.length })}</span>
							<Button variant="link" size="sm" disabled={busy} onClick={() => refreshModels(selected.id)}>
								{t("models.chatGpt.refresh")}
							</Button>
						</div>
					) : null}
					{selected.models.length > 0 ? (
						<SelectField
							inline
							side="top"
							label={t("models.modelsTitle")}
							value={draft.selectedModel ?? ""}
							options={selected.models.map(({ id, label }) => ({ value: id, label }))}
							disabled={busy}
							onChange={(model) => {
								void persist({ ...draft, selectedModel: model });
								setTestResult(null);
							}}
						/>
					) : null}
					{setEffort && catalogModel && efforts.length > 0 ? (
						<SelectField
							inline
							side="top"
							label={t("models.chatGpt.effort")}
							value={effort && efforts.includes(effort) ? effort : ""}
							options={[
								{ value: "", label: t("models.chatGpt.auto") },
								...efforts.map((value) => ({ value, label: value })),
							]}
							disabled={busy}
							onChange={(level) =>
								void run("effort", () => setEffort(selected.id, catalogModel.id, level || null), accept)
							}
						/>
					) : null}
					{adapter.share && (selected.botModel || draft.selectedModel) ? (
						<label
							htmlFor={shareId}
							className={cn(
								"flex min-h-[var(--control-md)] items-center justify-between gap-[var(--spacing-3)] text-caption font-medium text-[var(--color-text-secondary)]",
								busy ? "cursor-not-allowed" : "cursor-pointer",
							)}
						>
							{t("models.chatGpt.share")}
							<Switch
								id={shareId}
								checked={!!selected.botModel}
								busy={pending === "share"}
								disabled={busy}
								onChange={(event) => share(event.currentTarget.checked ? draft.selectedModel : null)}
							/>
						</label>
					) : null}
					{selected.models.length > 0 ? (
						<div className="flex flex-wrap items-center justify-between gap-[var(--spacing-2)] py-[var(--spacing-3)]">
							<Button
								variant="secondary"
								size="sm"
								loading={pending === "test"}
								disabled={busy || !draft.selectedModel}
								onClick={() => setConfirmation({ type: "test" })}
							>
								{t("models.tryTitle")}
							</Button>
							{selected.botModel &&
							draft.selectedModel &&
							selected.botModel !== draft.selectedModel &&
							adapter.share ? (
								<Button variant="link" size="sm" disabled={busy} onClick={() => share(draft.selectedModel)}>
									{t("models.chatGpt.changeShared")}
								</Button>
							) : null}
							{adapter.makePrimary &&
							adapter.share &&
							selected.models.some((item) => item.id === draft.selectedModel) &&
							!catalogError ? (
								<Button
									variant="primary"
									size="sm"
									disabled={busy}
									loading={pending === "primary"}
									onClick={() => setConfirmation({ type: "primary" })}
								>
									{t("models.chatGpt.primary")}
								</Button>
							) : null}
						</div>
					) : null}
					{catalogError || !selected.models.length ? (
						loadingModels ? null : (
							<div className="flex min-h-[var(--control-md)] flex-wrap items-center gap-[var(--spacing-2)]">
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
					body={
						confirmation.type === "primary"
							? t("models.chatGpt.primaryBody", { model: draft.selectedModel })
							: t(
									confirmation.type === "disconnect"
										? "models.chatGpt.disconnectBody"
										: confirmation.type === "remove"
											? "models.chatGpt.deleteBody"
											: "models.testCosts",
								)
					}
					confirmLabel={
						confirmation.type === "primary"
							? t("models.chatGpt.confirmPrimary")
							: t(
									confirmation.type === "disconnect"
										? "models.chatGpt.disconnect"
										: confirmation.type === "remove"
											? "models.delete"
											: "models.tryTitle",
								)
					}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					tone={confirmation.type === "primary" || confirmation.type === "test" ? "primary" : "danger"}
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
							if (confirmation.type === "primary") return makePrimary(selected, model);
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
