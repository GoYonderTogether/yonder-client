/**
 * Unified Mail Connector protocol shared by the server and all clients.
 *
 * One protocol covers every mail provider regardless of underlying transport or execution location:
 * - Cloud-hosted IMAP/SMTP (`qq-mail`, `imap`)
 * - Cloud or device-hosted REST API (`gmail`)
 * - Device-local mail (`apple-mail`) federated alongside cloud accounts
 */

export type MailProviderId = "qq-mail" | "gmail" | "imap" | "apple-mail";
export type MailCloudProviderId = "qq-mail" | "gmail" | "imap";
export type MailExecutionLocation = "cloud" | "device";
export type MailAuthKind = "imap_auth_code" | "oauth2" | "device_native";

/**
 * Persistent account lifecycle state:
 * - `connected`: credentials verified and active
 * - `verifying`: live verification in progress
 * - `needs_reauth`: permanent upstream auth failure (invalid_grant / AUTHENTICATIONFAILED / revoked)
 * - `error`: transient connectivity or upstream error; safe to retry
 * - `offline`: device-executed account whose host device is offline
 * - `disabled`: paused by the owner without deleting credentials
 */
export type MailAccountStatus = "connected" | "verifying" | "needs_reauth" | "error" | "offline" | "disabled";

/**
 * Interactive OAuth / auth-attempt state machine:
 * `awaiting_consent` → `exchanging` → `verifying` → `completed`
 * Clean terminal side exits (always roll back partial state): `cancelled` | `expired` | `failed`
 */
export type MailAuthAttemptState =
	| "awaiting_consent"
	| "exchanging"
	| "verifying"
	| "completed"
	| "cancelled"
	| "expired"
	| "failed";

/** Typed, allowlisted mail error codes safe to map into user-facing copy. */
export type MailErrorCode =
	| "invalid_email"
	| "missing_credential"
	| "auth_rejected"
	| "imap_disabled"
	| "account_mismatch"
	| "duplicate_account"
	| "oauth_not_configured"
	| "oauth_denied"
	| "oauth_expired"
	| "oauth_cancelled"
	| "oauth_state_invalid"
	| "upstream_unreachable"
	| "rate_limited"
	| "needs_reauth"
	| "device_offline"
	| "ambiguous_send_state"
	| "permission_denied"
	| "version_conflict"
	| "not_found"
	| "unsupported_operation";

/** Declarative provider capabilities so the protocol never flattens providers to a lowest common denominator. */
export interface MailProviderCapabilities {
	list: boolean;
	search: boolean;
	read: boolean;
	attachments: boolean;
	updateFlags: ("read" | "flagged")[];
	foldersOrLabels: "folders" | "labels" | "inbox_only";
	moveOrLabel: boolean;
	draft: boolean;
	send: boolean;
	/** True when send synchronously confirms provider message ID (e.g. Gmail API); false for SMTP. */
	sendReceiptGuaranteed: boolean;
}

/** Per-account owner-controlled permission switches. */
export interface MailAccountPermissions {
	read: boolean;
	organize: boolean;
	draft: boolean;
	send: boolean;
}

export type MailSetupFlow = "oauth_redirect" | "auth_code_paste" | "manual_imap";

export interface MailQuickSetupGuide {
	authCodePortalUrl?: string | undefined;
	helpUrl?: string | undefined;
	steps: string[];
	pastePlaceholder?: string | undefined;
}

export interface MailPermissionDescriptor {
	key: keyof MailAccountPermissions;
	label: string;
	description: string;
	tools: string[];
	defaultEnabled: boolean;
}

export interface MailProviderCatalogItem {
	id: MailCloudProviderId;
	displayName?: string | undefined;
	authKind: MailAuthKind;
	setupFlow?: MailSetupFlow | undefined;
	requiresManualForm?: boolean | undefined;
	supportsAliases?: boolean | undefined;
	defaultExecutionLocation: MailExecutionLocation;
	available: boolean;
	unavailableReason?: "oauth_not_configured" | "requires_desktop" | undefined;
	capabilities: MailProviderCapabilities;
	helpUrl?: string | undefined;
	quickSetup?: MailQuickSetupGuide | undefined;
	permissionDescriptors?: MailPermissionDescriptor[] | undefined;
}

export interface MailProviderCatalogResponse {
	items: MailProviderCatalogItem[];
}

/** Public view of a connected mailbox. Secrets are never included in this shape. */
export interface MailAccountView {
	id: string;
	provider: MailProviderId;
	email: string;
	aliases?: string[] | undefined;
	displayName: string;
	executionLocation: MailExecutionLocation;
	deviceId: string | null;
	deviceName: string | null;
	status: MailAccountStatus;
	enabled: boolean;
	permissions: MailAccountPermissions;
	capabilities: MailProviderCapabilities;
	revision: number;
	lastVerifiedAt: string | null;
	lastErrorCode: MailErrorCode | null;
	host?: string | null | undefined;
	createdAt: string;
	updatedAt: string;
}

export interface MailAccountListResponse {
	/** Historical data only. Missing live facts must not be treated as offline or absent. */
	snapshotUnavailable?: boolean;
	items: MailAccountView[];
}

/** Connect or reconnect a cloud IMAP/SMTP account (QQ Mail or generic IMAP). Verified before persisting. */
export interface ConnectMailAccountRequest {
	provider: "qq-mail" | "imap";
	email: string;
	authCode: string;
	aliases?: string[] | undefined;
	displayName?: string | undefined;
	imapHost?: string | undefined;
	imapPort?: number | undefined;
	smtpHost?: string | undefined;
	smtpPort?: number | undefined;
	permissions?: Partial<MailAccountPermissions> | undefined;
	/** When reconnecting an existing account, enforces strict identity matching (never overwrites another account). */
	reconnectAccountId?: string | undefined;
}

export interface UpdateMailAccountRequest {
	expectedRevision: number;
	enabled?: boolean | undefined;
	displayName?: string | undefined;
	aliases?: string[] | undefined;
	permissions?: Partial<MailAccountPermissions> | undefined;
}

export interface StartMailOAuthRequest {
	provider: "gmail";
	reconnectAccountId?: string | undefined;
	permissions?: Partial<MailAccountPermissions> | undefined;
}

export interface MailAuthAttemptView {
	id: string;
	provider: "gmail";
	state: MailAuthAttemptState;
	authorizeUrl: string | null;
	expiresAt: string;
	mailAccountId: string | null;
	email: string | null;
	errorCode: MailErrorCode | null;
	reconnectAccountId: string | null;
}

export interface StartMailOAuthResponse {
	attempt: MailAuthAttemptView;
}

export interface MailFolder {
	id: string;
	name: string;
	role: "inbox" | "sent" | "drafts" | "trash" | "spam" | "archive" | "custom";
	unreadCount?: number | undefined;
	totalCount?: number | undefined;
}

export interface MailAttachmentSummary {
	id: string;
	filename: string;
	mimeType: string;
	sizeBytes: number;
}

/** Canonical cross-provider message summary; always carries exact account + folder + provider ref. */
export interface MailMessageSummary {
	accountId: string;
	accountEmail: string;
	provider: MailProviderId;
	messageRef: string;
	rfcMessageId: string | null;
	threadId: string | null;
	folder: string;
	subject: string;
	from: string;
	to: string[];
	date: string | null;
	snippet: string;
	read: boolean;
	flagged: boolean;
	hasAttachments: boolean;
}

export interface MailMessageDetail extends MailMessageSummary {
	cc: string[];
	bodyText: string;
	truncated: boolean;
	attachments: MailAttachmentSummary[];
	/** Optimistic lock version hash required for read-before-write updates. */
	version: string;
}

export interface MailSendReceipt {
	status: "confirmed" | "accepted_unverified" | "ambiguous";
	accountId: string;
	accountEmail: string;
	fromAddress?: string | undefined;
	rfcMessageId: string;
	providerMessageId: string | null;
	threadId: string | null;
	note?: string | undefined;
}
