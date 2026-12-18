import type {
	MailAccountPermissions,
	MailAccountView,
	MailAuthAttemptView,
	MailErrorCode,
	MailProviderCatalogItem,
} from "@yonder/protocol";
import {
	Badge,
	Button,
	Field,
	FormSection,
	InlineError,
	ListGroup,
	ListRow,
	ListSwitch,
	PasswordField,
	Spinner,
	TextField,
} from "@yonder/ui-components";
import { ApiError, NetworkError, useMailActions } from "@yonder/ui-data";
import { ConfirmDialog, Overlay, useShellChrome } from "@yonder/ui-shell";
import { Check, ChevronDown, ChevronUp, ExternalLink, Plus, RefreshCw, Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConnectorArtwork } from "./connector-artwork.tsx";

const MAIL_ERRORS = new Set<MailErrorCode>([
	"invalid_email",
	"missing_credential",
	"auth_rejected",
	"imap_disabled",
	"account_mismatch",
	"duplicate_account",
	"oauth_not_configured",
	"oauth_denied",
	"oauth_expired",
	"oauth_cancelled",
	"oauth_state_invalid",
	"upstream_unreachable",
	"rate_limited",
	"needs_reauth",
	"device_offline",
	"ambiguous_send_state",
	"permission_denied",
	"version_conflict",
	"not_found",
	"unsupported_operation",
]);

/** Strip ASCII whitespace and hyphens from copied auth codes (e.g. QQ 16-char code). */
export function normalizeAuthCode(raw: string): string {
	return raw.replace(/[\s-]+/g, "");
}

export function extractMailErrorCode(cause: unknown): MailErrorCode | "unknown" {
	if (cause instanceof NetworkError) return "upstream_unreachable";
	if (cause instanceof ApiError) {
		if (MAIL_ERRORS.has(cause.code as MailErrorCode)) return cause.code as MailErrorCode;
		if (cause.status >= 500) return "upstream_unreachable";
	}
	return "unknown";
}

function splitEmail(email: string) {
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

const POLL_MS = 1500;
const QQ_HELP_URL = "https://help.mail.qq.com/detail/106/985";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface AccountConnectorPanelProps {
	provider: MailProviderCatalogItem;
	accounts: readonly MailAccountView[];
	onClose: () => void;
}

/**
 * Unified settings panel for multi-account cloud/account connectors (OAuth2 or credential auth).
 * Reuses the exact Overlay + ListGroup + ListSwitch + ConfirmDialog chrome of `ConnectorPanel`.
 */
export function AccountConnectorPanel({ provider, accounts, onClose }: AccountConnectorPanelProps) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const actions = useMailActions();
	const isOAuth = provider.authKind === "oauth2";
	const isImap = provider.id === "imap";
	const codeId = useId();

	const [formOpen, setFormOpen] = useState(!isOAuth && accounts.length === 0);
	const [reconnect, setReconnect] = useState<MailAccountView | null>(null);
	const [email, setEmail] = useState("");
	const [authCode, setAuthCode] = useState("");
	const [displayName, setDisplayName] = useState("");
	const [imapHost, setImapHost] = useState("");
	const [smtpHost, setSmtpHost] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [oauthAttempt, setOauthAttempt] = useState<MailAuthAttemptView | null>(null);
	const [popupBlocked, setPopupBlocked] = useState(false);
	const [expandedId, setExpandedId] = useState<string | null>(null);
	const [rowBusy, setRowBusy] = useState<string | null>(null);
	const [verifiedId, setVerifiedId] = useState<string | null>(null);
	const [removing, setRemoving] = useState<MailAccountView | null>(null);

	const mounted = useRef(true);
	const lock = useRef(false);
	const activeAttempt = useRef<string | null>(null);
	const actionsRef = useRef(actions);
	actionsRef.current = actions;
	const tRef = useRef(t);
	tRef.current = t;
	const polling =
		oauthAttempt?.state === "awaiting_consent" ||
		oauthAttempt?.state === "exchanging" ||
		oauthAttempt?.state === "verifying";
	const pollingAttemptId = polling ? (oauthAttempt?.id ?? null) : null;
	activeAttempt.current = pollingAttemptId;

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			if (activeAttempt.current) void actionsRef.current.cancelOAuth.mutateAsync(activeAttempt.current).catch(() => {});
		};
	}, []);

	// Poll OAuth attempt and react immediately when callback popup posts `yonder.mail.oauth.done`.
	useEffect(() => {
		if (!pollingAttemptId) return;
		const id = pollingAttemptId;
		let disposed = false;
		let inFlight = false;
		let timer: ReturnType<typeof setTimeout> | undefined;

		async function poll() {
			if (disposed || inFlight) return;
			inFlight = true;
			clearTimeout(timer);
			try {
				const next = await actionsRef.current.pollOAuthAttempt(id);
				if (disposed || !mounted.current) return;
				setOauthAttempt(next);
				if (next.state === "completed") {
					setError(null);
					void actionsRef.current.refresh();
					return;
				}
				if (next.state === "failed" || next.state === "expired") {
					setError(
						tRef.current(
							`connectors.mail.errors.${next.errorCode ?? (next.state === "expired" ? "oauth_expired" : "unknown")}`,
						),
					);
					return;
				}
				if (next.state === "cancelled") return;
			} catch {
				if (disposed || !mounted.current) return;
			} finally {
				inFlight = false;
			}
			if (!disposed) timer = setTimeout(() => void poll(), POLL_MS);
		}

		const onMsg = (e: MessageEvent) => {
			if (e.data && typeof e.data === "object" && (e.data as { type?: unknown }).type === "yonder.mail.oauth.done") {
				void poll();
			}
		};
		window.addEventListener("message", onMsg);
		timer = setTimeout(() => void poll(), POLL_MS);
		return () => {
			disposed = true;
			clearTimeout(timer);
			window.removeEventListener("message", onMsg);
		};
	}, [pollingAttemptId]);

	function closePanel() {
		if (activeAttempt.current) void actions.cancelOAuth.mutateAsync(activeAttempt.current).catch(() => {});
		onClose();
	}

	function openForm(target?: MailAccountView) {
		setReconnect(target ?? null);
		setEmail(target?.email ?? "");
		setAuthCode("");
		setDisplayName(target?.displayName ?? "");
		setImapHost("");
		setSmtpHost("");
		setError(null);
		setFormOpen(true);
	}

	async function startOAuth(target?: MailAccountView) {
		if (!provider.available || lock.current || polling) return;
		lock.current = true;
		setBusy(true);
		setError(null);
		setPopupBlocked(false);
		setReconnect(target ?? null);
		try {
			const { attempt } = await actions.startOAuth.mutateAsync({
				provider: "gmail",
				...(target ? { reconnectAccountId: target.id } : {}),
			});
			if (!mounted.current) return;
			setOauthAttempt(attempt);
			if (attempt.authorizeUrl) {
				setPopupBlocked(window.open(attempt.authorizeUrl, "_blank", "noopener,noreferrer") === null);
			}
		} catch (cause) {
			if (mounted.current) setError(t(`connectors.mail.errors.${extractMailErrorCode(cause)}`));
		} finally {
			lock.current = false;
			if (mounted.current) setBusy(false);
		}
	}

	async function cancelOAuth() {
		const id = activeAttempt.current;
		setOauthAttempt(null);
		setError(null);
		if (id) void actions.cancelOAuth.mutateAsync(id).catch(() => {});
	}

	async function submitCredentials(event: FormEvent) {
		event.preventDefault();
		if (lock.current) return;
		const cleanEmail = email.trim().toLowerCase();
		const cleanCode = normalizeAuthCode(authCode);
		if (!EMAIL_RE.test(cleanEmail)) return setError(t("connectors.mail.errors.invalid_email"));
		if (!cleanCode) return setError(t("connectors.mail.errors.missing_credential"));
		if (isImap && (!imapHost.trim() || !smtpHost.trim()))
			return setError(t("connectors.mail.errors.missing_credential"));

		lock.current = true;
		setBusy(true);
		setError(null);
		try {
			await actions.connect.mutateAsync({
				provider: provider.id as "qq-mail" | "imap",
				email: cleanEmail,
				authCode: cleanCode,
				...(displayName.trim() ? { displayName: displayName.trim() } : {}),
				...(isImap ? { imapHost: imapHost.trim(), smtpHost: smtpHost.trim() } : {}),
				...(reconnect ? { reconnectAccountId: reconnect.id } : {}),
			});
			if (!mounted.current) return;
			setFormOpen(false);
			setReconnect(null);
			setAuthCode("");
		} catch (cause) {
			if (mounted.current) setError(t(`connectors.mail.errors.${extractMailErrorCode(cause)}`));
		} finally {
			lock.current = false;
			if (mounted.current) setBusy(false);
		}
	}

	async function updateAccount(
		account: MailAccountView,
		patch: { enabled?: boolean; permissions?: Partial<MailAccountPermissions> },
	) {
		if (rowBusy) return;
		setRowBusy(account.id);
		setError(null);
		try {
			await actions.update.mutateAsync({ id: account.id, expectedRevision: account.revision, ...patch });
		} catch (cause) {
			setError(t(`connectors.mail.errors.${extractMailErrorCode(cause)}`));
		} finally {
			setRowBusy(null);
		}
	}

	async function verifyAccount(account: MailAccountView) {
		if (rowBusy) return;
		setRowBusy(account.id);
		setError(null);
		setVerifiedId(null);
		try {
			const updated = await actions.verify.mutateAsync(account.id);
			if (updated.status === "connected") setVerifiedId(account.id);
			else if (updated.lastErrorCode) setError(t(`connectors.mail.errors.${updated.lastErrorCode}`));
		} catch (cause) {
			setError(t(`connectors.mail.errors.${extractMailErrorCode(cause)}`));
		} finally {
			setRowBusy(null);
		}
	}

	async function confirmRemove() {
		if (!removing) return;
		setRowBusy(removing.id);
		try {
			await actions.remove.mutateAsync(removing.id);
			setRemoving(null);
		} catch (cause) {
			setError(t(`connectors.mail.errors.${extractMailErrorCode(cause)}`));
		} finally {
			setRowBusy(null);
		}
	}

	const name = t(`connectors.mail.providers.${provider.id}.name`);
	return (
		<Overlay
			open
			title={name}
			mode={mode}
			mobilePresentation="large-sheet"
			closeLabel={t("app.close")}
			onClose={closePanel}
		>
			<div className="flex flex-col gap-[var(--spacing-5)] p-[var(--spacing-4)]">
				<div className="flex items-center gap-[var(--spacing-3)]">
					<ConnectorArtwork id={provider.id} brand={provider.id} size={36} />
					<p className="text-body text-[var(--color-text-secondary)]">
						{t(`connectors.mail.providers.${provider.id}.description`)}
					</p>
				</div>

				{accounts.length > 0 ? (
					<ListGroup title={t("connectors.mail.accountsTitle")}>
						{accounts.map((account) => {
							const open = expandedId === account.id;
							const needsReauth = account.status === "needs_reauth";
							const subtitle = [
								account.displayName && account.displayName.toLowerCase() !== account.email.toLowerCase()
									? account.displayName
									: null,
								needsReauth && account.lastErrorCode ? t(`connectors.mail.errors.${account.lastErrorCode}`) : null,
							]
								.filter(Boolean)
								.join(" · ");
							return (
								<li key={account.id} className="border-b border-dashed border-[var(--color-border)] last:border-b-0">
									<div className="flex items-center gap-[var(--spacing-2)] pe-[var(--spacing-3)]">
										<button
											type="button"
											aria-expanded={open}
											onClick={() => setExpandedId(open ? null : account.id)}
											className="flex min-h-[var(--row-height)] min-w-0 flex-1 items-center gap-[var(--spacing-3)] px-[var(--spacing-4)] py-[var(--spacing-2)] text-start hover:bg-[var(--color-bg-hover)]"
										>
											<span className="min-w-0 flex-1">
												<span className="flex flex-wrap items-center gap-[var(--spacing-2)]">
													<span className="text-body font-medium [overflow-wrap:anywhere]">
														{splitEmail(account.email)}
													</span>
													<Badge
														tone={needsReauth || account.status === "error" ? "danger" : "neutral"}
														className={account.status === "connected" ? "text-[var(--color-success)]" : undefined}
													>
														{t(`connectors.mail.status.${account.status}`)}
													</Badge>
												</span>
												{subtitle ? (
													<span
														className={`block text-caption ${needsReauth ? "text-[var(--color-danger)]" : "text-[var(--color-text-tertiary)]"}`}
													>
														{subtitle}
													</span>
												) : null}
											</span>
											{open ? (
												<ChevronUp size={16} aria-hidden className="shrink-0 text-[var(--color-text-tertiary)]" />
											) : (
												<ChevronDown size={16} aria-hidden className="shrink-0 text-[var(--color-text-tertiary)]" />
											)}
										</button>
										{needsReauth ? (
											<Button
												size="sm"
												variant="primary"
												disabled={busy || polling}
												onClick={() => (isOAuth ? void startOAuth(account) : openForm(account))}
											>
												{t("connectors.mail.reauthorize")}
											</Button>
										) : null}
									</div>
									{open ? (
										<div className="border-t border-dashed border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-[var(--spacing-2)]">
											<ul className="overflow-hidden rounded-[var(--radius-control)] bg-[var(--color-bg-card)]">
												<ListSwitch
													title={t("connectors.mail.enabledSwitch")}
													checked={account.enabled}
													disabled={rowBusy === account.id}
													onChange={(enabled) => void updateAccount(account, { enabled })}
												/>
												{(["read", "organize", "draft", "send"] as const).map((perm) => (
													<ListSwitch
														key={perm}
														title={t(`connectors.mail.permissions.${perm}`)}
														checked={account.permissions[perm]}
														disabled={rowBusy === account.id || !account.enabled}
														onChange={(v) => void updateAccount(account, { permissions: { [perm]: v } })}
													/>
												))}
											</ul>
											<div className="mt-[var(--spacing-2)] flex flex-wrap gap-[var(--spacing-2)] px-[var(--spacing-1)]">
												<Button
													size="sm"
													variant="secondary"
													loading={rowBusy === account.id}
													onClick={() => void verifyAccount(account)}
												>
													{verifiedId === account.id ? (
														<Check size={14} aria-hidden />
													) : (
														<RefreshCw size={14} aria-hidden />
													)}
													{t(verifiedId === account.id ? "connectors.mail.verified" : "connectors.mail.verify")}
												</Button>
												<Button
													size="sm"
													variant="secondary"
													disabled={busy || polling}
													onClick={() => (isOAuth ? void startOAuth(account) : openForm(account))}
												>
													{t("connectors.mail.reauthorize")}
												</Button>
												<Button size="sm" variant="danger" onClick={() => setRemoving(account)}>
													<Trash2 size={14} aria-hidden />
													{t("connectors.mail.remove")}
												</Button>
											</div>
										</div>
									) : null}
								</li>
							);
						})}
						{!formOpen && !polling && provider.available ? (
							<ListRow
								title={t(isOAuth ? "connectors.mail.oauth.addAnotherGmail" : "connectors.mail.addAnotherAccount")}
								tone="accent"
								leading={<Plus size={16} aria-hidden />}
								disabled={busy}
								onClick={() => (isOAuth ? void startOAuth() : openForm())}
							/>
						) : null}
					</ListGroup>
				) : null}

				{error ? <InlineError>{error}</InlineError> : null}

				{isOAuth ? (
					polling ? (
						<div className="flex flex-col gap-[var(--spacing-3)] rounded-[var(--radius-card)] bg-[var(--color-bg-card)] p-[var(--spacing-4)]">
							<div className="flex items-center gap-[var(--spacing-2)] text-body font-medium">
								<Spinner size="sm" />
								<span>
									{t(
										oauthAttempt?.state === "exchanging"
											? "connectors.mail.oauth.exchanging"
											: oauthAttempt?.state === "verifying"
												? "connectors.mail.oauth.verifying"
												: "connectors.mail.oauth.awaitingConsent",
									)}
								</span>
							</div>
							{popupBlocked && oauthAttempt?.authorizeUrl ? (
								<a
									href={oauthAttempt.authorizeUrl}
									target="_blank"
									rel="noopener noreferrer"
									className="inline-flex items-center gap-[var(--spacing-1)] text-caption text-[var(--color-accent)] hover:underline"
								>
									{t("connectors.mail.oauth.openAuthorizePage")}
									<ExternalLink size={12} aria-hidden />
								</a>
							) : null}
							<Button size="sm" variant="secondary" onClick={() => void cancelOAuth()}>
								{t("app.cancel")}
							</Button>
						</div>
					) : accounts.length === 0 ? (
						<Button
							variant="primary"
							size="lg"
							loading={busy}
							disabled={!provider.available}
							onClick={() => void startOAuth()}
						>
							{t(provider.available ? "connectors.mail.oauth.connectGmail" : "connectors.mail.unavailable")}
						</Button>
					) : null
				) : formOpen ? (
					<form onSubmit={(e) => void submitCredentials(e)} className="flex flex-col gap-[var(--spacing-4)]">
						<FormSection
							title={
								reconnect
									? t("connectors.mail.form.reconnectTitle", { email: reconnect.email })
									: t("connectors.mail.form.connectTitle")
							}
						>
							<TextField
								label={t("connectors.mail.form.emailLabel")}
								type="email"
								autoComplete="email"
								value={email}
								readOnly={Boolean(reconnect)}
								disabled={busy}
								placeholder={t(
									provider.id === "qq-mail"
										? "connectors.mail.form.emailPlaceholderQQ"
										: "connectors.mail.form.emailPlaceholderImap",
								)}
								onChange={(e) => {
									setEmail(e.target.value);
									if (error) setError(null);
								}}
							/>
							<Field
								label={t(
									provider.id === "qq-mail"
										? "connectors.mail.form.authCodeLabelQQ"
										: "connectors.mail.form.authCodeLabelImap",
								)}
								htmlFor={codeId}
							>
								<PasswordField
									id={codeId}
									autoComplete="off"
									value={authCode}
									disabled={busy}
									showLabel={t("connectors.mail.form.showSecret")}
									hideLabel={t("connectors.mail.form.hideSecret")}
									placeholder={t(
										provider.id === "qq-mail"
											? "connectors.mail.form.authCodePlaceholderQQ"
											: "connectors.mail.form.authCodePlaceholderImap",
									)}
									onChange={(e) => {
										setAuthCode(e.target.value);
										if (error) setError(null);
									}}
									onPaste={(e) => {
										const pasted = e.clipboardData.getData("text");
										if (/[\s-]/.test(pasted)) {
											e.preventDefault();
											setAuthCode(normalizeAuthCode(pasted));
										}
									}}
								/>
							</Field>
							{isImap ? (
								<>
									<TextField
										label={t("connectors.mail.form.imapHostLabel")}
										value={imapHost}
										disabled={busy}
										placeholder="imap.example.com"
										onChange={(e) => setImapHost(e.target.value)}
									/>
									<TextField
										label={t("connectors.mail.form.smtpHostLabel")}
										value={smtpHost}
										disabled={busy}
										placeholder="smtp.example.com"
										onChange={(e) => setSmtpHost(e.target.value)}
									/>
								</>
							) : null}
							<TextField
								label={t("connectors.mail.form.displayNameLabel")}
								value={displayName}
								disabled={busy}
								placeholder={t("connectors.mail.form.displayNamePlaceholder")}
								onChange={(e) => setDisplayName(e.target.value)}
							/>
						</FormSection>
						{provider.id === "qq-mail" ? (
							<a
								href={provider.helpUrl ?? QQ_HELP_URL}
								target="_blank"
								rel="noopener noreferrer"
								className="inline-flex items-center gap-[var(--spacing-1)] text-caption text-[var(--color-accent)] hover:underline"
							>
								{t("connectors.mail.form.qqHelpLink")}
								<ExternalLink size={12} aria-hidden />
							</a>
						) : null}
						<div className="flex justify-end gap-[var(--spacing-2)]">
							<Button
								type="button"
								variant="secondary"
								disabled={busy}
								onClick={() => (accounts.length ? setFormOpen(false) : closePanel())}
							>
								{t("app.cancel")}
							</Button>
							<Button type="submit" variant="primary" loading={busy}>
								{t(reconnect ? "connectors.mail.form.submitReconnect" : "connectors.mail.form.submitConnect")}
							</Button>
						</div>
					</form>
				) : null}
			</div>

			<ConfirmDialog
				open={Boolean(removing)}
				title={removing ? t("connectors.mail.removeTitle", { email: removing.email }) : ""}
				body={t("connectors.mail.removeBody")}
				confirmLabel={t("connectors.mail.removeConfirm")}
				cancelLabel={t("app.cancel")}
				closeLabel={t("app.close")}
				backLabel={t("app.back")}
				busy={Boolean(removing && rowBusy === removing.id)}
				onConfirm={() => void confirmRemove()}
				onCancel={() => setRemoving(null)}
			/>
		</Overlay>
	);
}
