import type { MailAccountPermissions, MailAccountView, MailErrorCode, MailProviderCatalogItem } from "@yonder/protocol";
import {
	Badge,
	Button,
	ConnectorArtwork,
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
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Check, ChevronDown, ChevronUp, Plus, RefreshCw, Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { openProviderLink, ProviderLink } from "../../../lib/provider-link.tsx";
import { PasteCredential } from "./paste-credential.tsx";
import { useMailOAuthAttempt } from "./use-mail-oauth-attempt.ts";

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

// Only these exact public domains use implicit TLS on both default ports (993/465).
function neteaseMail(email: string) {
	const domain = email.trim().toLowerCase().split("@")[1];
	if (domain !== "163.com" && domain !== "126.com" && domain !== "yeah.net") return null;
	return {
		href: domain === "yeah.net" ? "https://www.yeah.net/" : `https://mail.${domain}/`,
		imapHost: `imap.${domain}`,
		smtpHost: `smtp.${domain}`,
	};
}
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
	const preset = isImap ? neteaseMail(email) : null;
	const [expandedId, setExpandedId] = useState<string | null>(null);
	const [rowBusy, setRowBusy] = useState<string | null>(null);
	const [verifiedId, setVerifiedId] = useState<string | null>(null);
	const [removing, setRemoving] = useState<MailAccountView | null>(null);

	const mounted = useRef(true);
	const lock = useRef(false);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);
	const oauth = useMailOAuthAttempt({
		pollAttempt: (id) => actions.pollOAuthAttempt(id),
		cancelAttempt: (id) => actions.cancelOAuth.mutateAsync(id),
		onCompleted: () => {
			setError(null);
			void actions.refresh();
		},
		onErrorCode: (code) => {
			setError(t(`connectors.mail.errors.${code}`));
		},
	});
	const oauthAttempt = oauth.attempt;
	const polling = oauth.polling;

	function closePanel() {
		oauth.cancel();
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
		setReconnect(target ?? null);
		try {
			const { attempt } = await actions.startOAuth.mutateAsync({
				provider: "gmail",
				...(target ? { reconnectAccountId: target.id } : {}),
			});
			if (!mounted.current) return;
			oauth.setAttempt(attempt);
			if (attempt.authorizeUrl) {
				await openProviderLink(attempt.authorizeUrl).catch(() => {
					if (mounted.current) setError(t("nav.openInBrowserFailed"));
				});
			}
		} catch (cause) {
			if (mounted.current) setError(t(`connectors.mail.errors.${extractMailErrorCode(cause)}`));
		} finally {
			lock.current = false;
			if (mounted.current) setBusy(false);
		}
	}

	function cancelOAuth() {
		oauth.cancel();
		setError(null);
	}

	async function submitCredentials(event: FormEvent) {
		event.preventDefault();
		if (lock.current) return;
		const cleanEmail = email.trim().toLowerCase();
		const cleanCode = isImap ? authCode.trim() : normalizeAuthCode(authCode);
		if (!EMAIL_RE.test(cleanEmail)) return setError(t("connectors.mail.errors.invalid_email"));
		if (!cleanCode) return setError(t("connectors.mail.errors.missing_credential"));
		if (isImap && !preset && (!imapHost.trim() || !smtpHost.trim()))
			return setError(t("connectors.mail.errors.missing_imap_host"));

		lock.current = true;
		setBusy(true);
		setError(null);
		try {
			await actions.connect.mutateAsync({
				provider: provider.id as "qq-mail" | "imap",
				email: cleanEmail,
				authCode: cleanCode,
				...(displayName.trim() ? { displayName: displayName.trim() } : {}),
				...(isImap
					? { imapHost: preset?.imapHost ?? imapHost.trim(), smtpHost: preset?.smtpHost ?? smtpHost.trim() }
					: {}),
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
		if (!removing || rowBusy) return;
		setError(null);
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
						{formOpen && !isOAuth ? (
							<>
								{isImap
									? preset
										? t("connectors.mail.form.neteaseGuide")
										: t("connectors.mail.form.imapGuide")
									: t("connectors.mail.form.qqGuide")}{" "}
								{!isImap || preset ? (
									<ProviderLink href={preset?.href ?? "https://mail.qq.com/"}>
										{t(preset ? "connectors.mail.form.neteaseOpen" : "connectors.mail.form.qqOpen")}
									</ProviderLink>
								) : null}
							</>
						) : isOAuth && !provider.available ? (
							t("connectors.mail.oauth.notConfigured")
						) : (
							t(`connectors.mail.providers.${provider.id}.description`)
						)}
					</p>
				</div>

				{accounts.length > 0 ? (
					<ListGroup title={t("connectors.mail.accountsTitle")}>
						{accounts.map((account) => {
							const open = expandedId === account.id;
							const accountStatus = account.enabled ? account.status : "disabled";
							const needsReauth = accountStatus === "needs_reauth";
							const subtitle = [
								account.displayName && account.displayName.toLowerCase() !== account.email.toLowerCase()
									? account.displayName
									: null,
								needsReauth && account.lastErrorCode ? t(`connectors.mail.errors.${account.lastErrorCode}`) : null,
							]
								.filter(Boolean)
								.join(" · ");
							return (
								<li key={account.id}>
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
														tone={needsReauth || accountStatus === "error" ? "danger" : "neutral"}
														className={accountStatus === "connected" ? "text-[var(--color-success)]" : undefined}
													>
														{t(`connectors.mail.status.${accountStatus}`)}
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
												<ChevronUp
													size={ICON_SIZE.sm}
													aria-hidden
													className="shrink-0 text-[var(--color-text-tertiary)]"
												/>
											) : (
												<ChevronDown
													size={ICON_SIZE.sm}
													aria-hidden
													className="shrink-0 text-[var(--color-text-tertiary)]"
												/>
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
										<div className="border-t border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] p-[var(--spacing-2)]">
											<ListGroup>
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
											</ListGroup>
											<div className="mt-[var(--spacing-2)] flex flex-wrap gap-[var(--spacing-2)] px-[var(--spacing-1)]">
												<Button
													size="sm"
													variant="secondary"
													loading={rowBusy === account.id}
													onClick={() => void verifyAccount(account)}
												>
													{verifiedId === account.id ? (
														<Check size={ICON_SIZE.sm} aria-hidden />
													) : (
														<RefreshCw size={ICON_SIZE.sm} aria-hidden />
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
												<Button
													size="sm"
													variant="danger"
													onClick={() => {
														setError(null);
														setRemoving(account);
													}}
												>
													<Trash2 size={ICON_SIZE.sm} aria-hidden />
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
								leading={<Plus size={ICON_SIZE.sm} aria-hidden />}
								disabled={busy}
								onClick={() => (isOAuth ? void startOAuth() : openForm())}
							/>
						) : null}
					</ListGroup>
				) : null}

				{error && !removing ? <InlineError>{error}</InlineError> : null}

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
							{oauth.offline ? (
								<p className="text-caption text-[var(--color-warning)]">{t("connectors.mail.oauth.offlinePaused")}</p>
							) : oauth.retrying ? (
								<p className="text-caption text-[var(--color-text-secondary)]">
									{t("connectors.mail.oauth.retryingStatus")}
								</p>
							) : null}
							{oauth.remainingSec !== null ? (
								<p className="text-micro text-[var(--color-text-tertiary)]">
									{t("connectors.mail.oauth.expiresIn", {
										time: `${Math.floor(oauth.remainingSec / 60)}:${String(oauth.remainingSec % 60).padStart(2, "0")}`,
									})}
								</p>
							) : null}
							{oauthAttempt?.state === "awaiting_consent" && oauthAttempt.authorizeUrl ? (
								<ProviderLink href={oauthAttempt.authorizeUrl}>
									{t("connectors.mail.oauth.openAuthorizePage")}
								</ProviderLink>
							) : null}
							<div className="flex flex-wrap gap-[var(--spacing-2)]">
								<Button size="sm" variant="secondary" disabled={oauth.offline} onClick={oauth.pollNow}>
									{t("app.retry")}
								</Button>
								<Button size="sm" variant="secondary" onClick={cancelOAuth}>
									{t("app.cancel")}
								</Button>
							</div>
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
									if (email.split("@")[1]?.toLowerCase() !== e.target.value.split("@")[1]?.toLowerCase()) {
										setImapHost("");
										setSmtpHost("");
									}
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
									trailing={
										<PasteCredential
											inputId={codeId}
											disabled={busy}
											normalize={(value) => (isImap ? value : normalizeAuthCode(value))}
											onPasteValue={(text) => {
												setAuthCode(text);
												setError(null);
											}}
										/>
									}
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
										if (!isImap && /[\s-]/.test(pasted)) {
											e.preventDefault();
											setAuthCode(normalizeAuthCode(pasted));
										}
									}}
								/>
							</Field>
							{isImap && !preset ? (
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
				error={error}
				title={removing ? t("connectors.mail.removeTitle", { email: removing.email }) : ""}
				body={t("connectors.mail.removeBody")}
				confirmLabel={t("connectors.mail.removeConfirm")}
				cancelLabel={t("app.cancel")}
				closeLabel={t("app.close")}
				backLabel={t("app.back")}
				busy={Boolean(removing && rowBusy === removing.id)}
				onConfirm={() => void confirmRemove()}
				onCancel={() => {
					if (!rowBusy) {
						setRemoving(null);
						setError(null);
					}
				}}
			/>
		</Overlay>
	);
}
