import { Button, EmptyState, ListGroup, ListRow } from "@yonder/ui-components";
import {
	ApiError,
	NetworkError,
	type SessionSummary,
	useDevices,
	useMe,
	useRevokeSession,
	useSessions,
	useSignOut,
} from "@yonder/ui-data";
import { ChevronRight, Globe } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { DeleteAccountFlow } from "./delete-account-flow.tsx";
import { DeviceRow, deviceDisplayName } from "./devices-section.tsx";
import { HandleEditor } from "./handle-editor.tsx";

export type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface AccountFailure {
	text: string;
	field?: "handle" | "target" | "confirmHandle";
}

function readableDate(iso: unknown): string {
	if (typeof iso !== "string") return "";
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString();
}

export function describeAccountFailure(error: unknown, t: Translate): AccountFailure {
	if (error instanceof NetworkError) return { text: t("auth.errors.network") };
	if (!(error instanceof ApiError)) return { text: t("auth.errors.unknown") };
	switch (error.code) {
		case "handle_taken":
			return { text: t("me.handle.errors.taken"), field: "handle" };
		case "handle_reserved":
			return { text: t("me.handle.errors.reserved"), field: "handle" };
		case "handle_cooldown":
			return {
				text: t("me.handle.errors.cooldown", { date: readableDate(error.details?.nextChangeAt) }),
				field: "handle",
			};
		case "phone_taken":
			return { text: t("auth.errors.phoneTaken"), field: "target" };
		case "code_invalid":
			return { text: t("auth.errors.codeInvalid", { remaining: Number(error.details?.remainingAttempts ?? 0) }) };
		case "code_expired":
			return { text: t("auth.errors.codeExpired") };
		case "code_rate_limited":
		case "rate_limited": {
			const seconds = Number(error.details?.retryAfter ?? 60);
			return {
				text: t(error.code === "code_rate_limited" ? "auth.errors.codeRateLimited" : "auth.errors.rateLimited", {
					seconds,
				}),
			};
		}
		case "invalid_request": {
			const field = error.details?.field;
			if (field === "handle") return { text: t("me.handle.errors.invalid"), field: "handle" };
			if (field === "newTarget" || field === "target") {
				return { text: t("auth.errors.invalidPhone"), field: "target" };
			}
			if (field === "confirmHandle") {
				return { text: t("me.account.deleteAccountConfirmMismatch"), field: "confirmHandle" };
			}
			return { text: t("auth.errors.unknown") };
		}
		default:
			return { text: t(`errors.${error.code}`) };
	}
}

function LoginMethods({ onChangePhone, wechatLink }: { onChangePhone: () => void; wechatLink?: ReactNode }) {
	const { t } = useTranslation();
	const me = useMe();
	const methods = me.data?.signInMethods ?? [];
	return (
		<ListGroup title={t("me.loginMethods.title")}>
			{methods.length === 0 ? <ListRow title="—" disabled className="hover:bg-transparent" /> : null}
			{methods.map((method) =>
				method.channel === "sms" ? (
					<ListRow
						key="sms"
						title={t("me.loginMethods.sms")}
						trailing={<span className="tabular-nums">{method.masked}</span>}
						chevron
						onClick={onChangePhone}
					/>
				) : (
					<ListRow
						key="wechat"
						title={t("me.loginMethods.wechat")}
						trailing={t("me.loginMethods.wechatBound")}
						disabled
						className="hover:bg-transparent"
					/>
				),
			)}
			{me.data ? wechatLink : null}
		</ListGroup>
	);
}

export interface AccountSectionProps {
	/** Opens the change-password page (账号与安全 › 修改密码). */
	onChangePassword: () => void;
	/** Opens the change-phone page (账号与安全 › 登录方式 › 手机号). */
	onChangePhone: () => void;
	/** After an explicit sign-out the next sign-in starts fresh, not on this page. */
	onSignedOut: () => void;
	onOpenDevices?: () => void;
	wechatLink?: ReactNode;
}

/**
 * 账号与安全: the phone number, the password, the devices that are signed in, signing out, and
 * deleting the account. Every action here is real; none of them is a placeholder.
 */
export function AccountSection({
	onChangePassword,
	onChangePhone,
	onSignedOut,
	onOpenDevices,
	wechatLink,
}: AccountSectionProps) {
	const { t } = useTranslation();
	const me = useMe();
	const sessions = useSessions();
	const devices = useDevices();
	const revoke = useRevokeSession();
	const signOut = useSignOut();

	const [confirmingDelete, setConfirmingDelete] = useState(false);

	const hasPassword = me.data?.hasPassword ?? false;
	const sessionItems = sessions.data?.items ?? [];
	const webSessions = sessionItems.filter((session) => session.platform === "web");
	const otherSessions = sessionItems.filter((session) => session.platform !== "web");

	function renderSession(session: SessionSummary) {
		const device = devices.data?.items.find((item) => item.id === session.deviceId);
		const name = device ? deviceDisplayName(device) : session.deviceName;
		return (
			<DeviceRow
				key={session.id}
				name={name}
				systemName={name === device?.name ? undefined : device?.name}
				platform={session.platform}
				current={session.current}
				lastSeenAt={session.lastSeenAt}
				status={device?.status}
			>
				{!session.current ? (
					<Button
						type="button"
						variant="secondary"
						size="sm"
						loading={revoke.isPending && revoke.variables === session.id}
						onClick={() => revoke.mutate(session.id)}
					>
						{t("me.account.sessionRevoke")}
					</Button>
				) : null}
			</DeviceRow>
		);
	}

	return (
		<div className="flex flex-col gap-[var(--spacing-6)]">
			<HandleEditor />

			<LoginMethods onChangePhone={onChangePhone} wechatLink={wechatLink} />

			<ListGroup>
				<ListRow
					title={hasPassword ? t("me.account.changePassword") : t("me.account.setPassword")}
					trailing={hasPassword ? t("me.account.passwordSet") : t("me.account.passwordNotSet")}
					chevron
					onClick={onChangePassword}
				/>
			</ListGroup>

			<ListGroup
				title={
					onOpenDevices ? (
						<button
							type="button"
							onClick={onOpenDevices}
							aria-label={t("me.devices.open")}
							className="flex min-h-[var(--control-sm)] items-center gap-[var(--spacing-1)] rounded-[var(--radius-control-sm)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
						>
							{t("me.account.sessions")}
							<ChevronRight size={14} aria-hidden />
						</button>
					) : (
						t("me.account.sessions")
					)
				}
			>
				{sessions.isLoading ? (
					<ListRow title={t("app.loading")} disabled className="hover:bg-transparent" />
				) : sessions.isError && !sessions.data ? (
					<ListRow
						title={t("me.devices.loadFailed")}
						trailing={t("app.retry")}
						onClick={() => void sessions.refetch()}
					/>
				) : sessionItems.length ? (
					<>
						{otherSessions.map(renderSession)}
						{webSessions.length > 0 ? (
							<li>
								<details className="group">
									<summary className="flex min-h-[var(--row-height)] cursor-pointer list-none items-center gap-[var(--spacing-3)] rounded-[var(--radius-control-sm)] px-[var(--spacing-4)] py-[var(--spacing-2)] text-body text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)] [&::-webkit-details-marker]:hidden">
										<Globe
											size={18}
											strokeWidth={1.7}
											className="shrink-0 text-[var(--color-text-tertiary)]"
											aria-hidden
										/>
										{t("me.devices.platforms.web")}
										<ChevronRight
											size={14}
											className="ms-auto shrink-0 text-[var(--color-text-tertiary)] group-open:rotate-90"
											aria-hidden
										/>
									</summary>
									<ul>{webSessions.map(renderSession)}</ul>
								</details>
							</li>
						) : null}
					</>
				) : (
					<EmptyState variant="inline" as="li" title={t("me.account.sessionsEmpty")} />
				)}
			</ListGroup>

			<ListGroup>
				<ListRow
					title={t("me.account.signOut")}
					tone="danger"
					onClick={() => {
						// The page is left in the same click: once the session is gone this screen unmounts,
						// and a callback that waits for the request would never run.
						signOut.mutate();
						onSignedOut();
					}}
					disabled={signOut.isPending}
					className="justify-center"
				/>
			</ListGroup>

			<div className="flex flex-col gap-[var(--spacing-3)]">
				{confirmingDelete ? (
					<DeleteAccountFlow onCancel={() => setConfirmingDelete(false)} />
				) : (
					<button
						type="button"
						onClick={() => setConfirmingDelete(true)}
						className="self-center px-[var(--spacing-3)] py-[var(--spacing-2)] text-caption text-[var(--color-text-tertiary)] hover:text-[var(--color-danger)]"
					>
						{t("me.account.deleteAccount")}
					</button>
				)}
			</div>
		</div>
	);
}
