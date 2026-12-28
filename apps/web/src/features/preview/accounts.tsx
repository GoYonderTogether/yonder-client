import { AuthStack, AuthTitle } from "@yonder/auth-presentation";
import type { SignInResponse } from "@yonder/protocol";
import { Button, TextField } from "@yonder/ui-components";
import { clearInvite, readInvite, useData, useSignOut } from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { BUILD_VERSION } from "../../lib/config.ts";
import { defaultMessagePath } from "../../lib/default-message-path.ts";
import { useDeviceInfo } from "../../lib/device-info.ts";

type Account = { accountId: string; createdAt: string };
type Session = SignInResponse & { previewAllowed: true; previewOnboardingRequired?: boolean };
const requestKey = "yonder.preview.pending-create";

export default function PreviewAccounts({ settings = false }: { settings?: boolean }) {
	const { client, storage, startSession } = useData();
	const signOut = useSignOut();
	const device = useDeviceInfo(storage, BUILD_VERSION);
	const navigate = useNavigate();
	const { i18n } = useTranslation();
	const zh = i18n.language.startsWith("zh");
	const [accounts, setAccounts] = useState<Account[]>();
	const [failed, setFailed] = useState(false);
	const [busy, setBusy] = useState(false);
	const [code, setCode] = useState(() => readInvite(storage) ?? "");
	const [inviteFailed, setInviteFailed] = useState(false);
	const [confirm, setConfirm] = useState(false);
	const [showList, setShowList] = useState(!settings);
	const [attempt, setAttempt] = useState(0);
	const pending = useRef(false);
	useEffect(() => {
		if (!showList) return;
		let live = true;
		if (attempt > 0) setFailed(false);
		void client
			.request<{ accounts: Account[] }>("/v1/auth/preview/list", { body: {}, authenticated: false })
			.then((data) => {
				if (
					!Array.isArray(data?.accounts) ||
					data.accounts.some((row) => !row?.accountId || !Number.isFinite(Date.parse(row.createdAt)))
				)
					throw Error();
				if (live) setAccounts(data.accounts);
			})
			.catch(() => {
				if (live) setFailed(true);
			});
		return () => {
			live = false;
		};
	}, [showList, client, attempt]);

	async function enter(accountId?: string) {
		if (pending.current) return;
		if (!accountId && code.trim() && !/^[a-zA-Z0-9_-]{1,64}$/.test(code.trim())) {
			setInviteFailed(true);
			return;
		}
		pending.current = true;
		setBusy(true);
		setInviteFailed(false);
		setFailed(false);
		try {
			let body: unknown;
			if (accountId) body = { accountId, device };
			else {
				// A lost response must not create another account on retry.
				const requestId = sessionStorage.getItem(requestKey) ?? crypto.randomUUID();
				sessionStorage.setItem(requestKey, requestId);
				const inviteCode = code.trim();
				body = { requestId, confirm: true, device, ...(inviteCode ? { inviteCode } : {}) };
			}
			const result = await client.request<Session>(accountId ? "/v1/auth/preview/login" : "/v1/auth/preview/create", {
				body,
				authenticated: false,
			});
			if (result.previewAllowed !== true || !result.refreshToken || !result.accessToken) throw Error();
			if (settings) await signOut.mutateAsync(undefined).catch(() => undefined);
			await startSession(result);
			setConfirm(false);
			if (!accountId) clearInvite(storage);
			sessionStorage.removeItem(requestKey);
			navigate(
				result.isNewAccount || result.me?.onboardingRequired || result.previewOnboardingRequired
					? "/setup/you"
					: defaultMessagePath(),
				{
					replace: true,
				},
			);
		} catch (error) {
			if (
				!accountId &&
				code.trim() &&
				error instanceof Error &&
				"code" in error &&
				String(error.code).startsWith("invite_")
			) {
				setInviteFailed(true);
				return;
			}
			setFailed(true);
		} finally {
			pending.current = false;
			setBusy(false);
		}
	}

	const problem = failed ? (
		<p role="alert" className="text-caption">
			{zh
				? "无法使用体验号。请确认设备已配对、网络可用后重试。"
				: "Check this device’s pairing and network, then retry."}
		</p>
	) : null;
	const dialog = confirm ? (
		<ConfirmDialog
			open
			compact
			title={
				settings
					? zh
						? "重置为新用户？"
						: "Start over as a new user?"
					: zh
						? "新建体验号？"
						: "Create a preview account?"
			}
			body={
				<div className="flex flex-col gap-[var(--spacing-3)]">
					<p>
						{zh
							? "从首次设置开始。旧号、内容和其他设备的登录状态都会保留。"
							: "Start setup with a new account. Your old account, content and other devices are unchanged."}
					</p>
					<TextField
						disabled={busy}
						label={zh ? "邀请码（可选）" : "Invitation code (optional)"}
						value={code}
						autoComplete="off"
						maxLength={64}
						onChange={(event) => {
							setCode(event.currentTarget.value);
							setInviteFailed(false);
							setFailed(false);
						}}
					/>
				</div>
			}
			error={
				inviteFailed
					? zh
						? "邀请码不可用，请检查或清空后重试。"
						: "Check or clear the invitation code and try again."
					: failed
						? zh
							? "无法创建，请检查网络与配对后重试。"
							: "Couldn’t create the account. Check pairing and connection."
						: null
			}
			confirmLabel={zh ? "新建并进入" : "Create and continue"}
			cancelLabel={zh ? "取消" : "Cancel"}
			closeLabel={zh ? "关闭" : "Close"}
			busy={busy}
			onCancel={() => {
				setConfirm(false);
				setInviteFailed(false);
				setFailed(false);
			}}
			onConfirm={() => void enter()}
		/>
	) : null;

	const choices = (
		<>
			{" "}
			{!accounts &&
				(failed ? (
					<Button type="button" onClick={() => setAttempt((n) => n + 1)}>
						{zh ? "重试" : "Retry"}
					</Button>
				) : (
					<p role="status">{zh ? "正在获取体验号…" : "Loading accounts…"}</p>
				))}
			{accounts && accounts.length > 0 && (
				<div className="flex max-h-[35dvh] flex-col gap-[var(--spacing-2)] overflow-y-auto">
					{accounts.map((account) => (
						<Button
							key={account.accountId}
							type="button"
							variant="secondary"
							className="shrink-0"
							block
							disabled={busy}
							onClick={() => void enter(account.accountId)}
						>
							{zh ? "体验号" : "Account"} {account.accountId.slice(-6)} ·{" "}
							{new Date(account.createdAt).toLocaleDateString(zh ? "zh-CN" : "en")}
						</Button>
					))}
				</div>
			)}
		</>
	);
	if (settings)
		return (
			<section className="flex flex-col items-start gap-[var(--spacing-1)] px-[var(--spacing-3)]">
				<h2 className="text-caption font-medium text-[var(--color-text-tertiary)]">
					{zh ? "开发者选项" : "Developer options"}
				</h2>
				<Button
					type="button"
					variant="link"
					disabled={busy || signOut.isPending}
					onClick={() => setShowList((v) => !v)}
				>
					{showList ? (zh ? "收起体验号" : "Hide accounts") : zh ? "切换体验号" : "Switch preview account"}
				</Button>
				{showList && choices}
				<Button
					type="button"
					variant="link"
					disabled={busy || signOut.isPending}
					onClick={() => navigate("/setup/you")}
				>
					{zh ? "重新进入首次设置" : "Reopen setup"}
				</Button>
				<Button type="button" variant="link" disabled={busy || signOut.isPending} onClick={() => setConfirm(true)}>
					{zh ? "重置为新用户" : "Start as a new user"}
				</Button>
				{problem}
				{dialog}
			</section>
		);

	return (
		<AuthStack as="div">
			<AuthTitle as="h1">{zh ? "选择体验号" : "Choose a preview account"}</AuthTitle>
			<p className="text-caption text-[var(--color-text-secondary)]">
				{zh
					? "所有体验人员共享这些账号，请勿输入私人信息。"
					: "These accounts are shared with all testers. Keep personal information out."}
			</p>
			{problem}
			{choices}
			{accounts && (
				<>
					{" "}
					<Button type="button" size="lg" variant="primary" block disabled={busy} onClick={() => setConfirm(true)}>
						{zh ? "新建体验号" : "Create a preview account"}
					</Button>
				</>
			)}
			{dialog}
		</AuthStack>
	);
}
