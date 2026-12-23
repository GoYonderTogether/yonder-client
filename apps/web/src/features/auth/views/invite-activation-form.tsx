import { AuthActions, AuthStack, AuthTitle } from "@yonder/auth-presentation";
import type { DeviceInfo, SignInResponse } from "@yonder/protocol";
import { Button, Field, TextInput } from "@yonder/ui-components";
import { ApiError, useApi } from "@yonder/ui-data";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { readClipboardText } from "../../../lib/clipboard.ts";
import { describeFailure, type Translate } from "../hooks/describe-failure.ts";

/** Normalize manual entry / paste into uppercase alphanumeric while preserving legacy long codes. */
function normalizeInviteInput(raw: string): string {
	return raw.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

export function InviteActivationForm({
	ticket,
	prefill,
	device,
	onSignedIn,
	onSwitchAccount,
	renderSuggestion,
}: {
	ticket: string;
	prefill: string | null;
	device: DeviceInfo;
	onSignedIn: (result: SignInResponse) => void;
	onSwitchAccount: () => void;
	renderSuggestion?: (fill: (value: string) => void, disabled: boolean) => ReactNode;
}) {
	const { t } = useTranslation();
	const api = useApi();
	const [code, setCode] = useState(() => (prefill ? normalizeInviteInput(prefill) : ""));
	const [failure, setFailure] = useState<unknown>(null);
	const [pasting, setPasting] = useState(false);
	const [busy, setBusy] = useState(false);
	const request = useRef(false);
	const expired = failure instanceof ApiError && failure.code === "invite_ticket_expired";

	async function submit() {
		const trimmed = code.trim();
		if (request.current || expired || !trimmed) return;
		request.current = true;
		setBusy(true);
		setFailure(null);
		try {
			onSignedIn(await api.redeemInvite({ ticket, code: trimmed, device }));
		} catch (error) {
			setFailure(error);
		} finally {
			request.current = false;
			setBusy(false);
		}
	}

	async function paste(input: HTMLInputElement | null | undefined) {
		const text = await readClipboardText();
		if (text !== null) {
			setCode(normalizeInviteInput(text));
			setFailure(null);
			setPasting(false);
		} else {
			setPasting(true);
		}
		input?.focus();
	}

	return (
		<form
			className="[&+button]:hidden"
			onSubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
		>
			<AuthStack as="div">
				<AuthTitle as="h1">{t("auth.inviteActivation.title")}</AuthTitle>
				<Field
					label={t("auth.inviteActivation.code")}
					htmlFor="beta-invite-code"
					action={
						<Button
							type="button"
							variant="link"
							size="sm"
							disabled={busy || expired}
							onClick={(event) => void paste(event.currentTarget.form?.querySelector("input"))}
						>
							{t("auth.inviteActivation.paste")}
						</Button>
					}
				>
					<TextInput
						id="beta-invite-code"
						className="auth-control font-mono uppercase tracking-[0.14em]"
						fieldSize="lg"
						autoComplete="off"
						autoCapitalize="characters"
						spellCheck={false}
						disabled={busy || expired}
						value={code}
						onChange={(event) => {
							setCode(normalizeInviteInput(event.target.value));
							setFailure(null);
							setPasting(false);
						}}
					/>
				</Field>
				{renderSuggestion?.((value) => {
					setCode(normalizeInviteInput(value));
					setPasting(false);
					setFailure(null);
				}, busy || expired)}
				{pasting ? (
					<p className="text-caption text-[var(--color-text-secondary)]" role="status">
						{t("auth.inviteActivation.pasteHint")}
					</p>
				) : null}
				{failure ? (
					<p role="alert" className="text-caption text-[var(--color-danger)]">
						{describeFailure(failure, t as unknown as Translate).text}
					</p>
				) : null}
				<AuthActions as="div">
					<Button
						type="submit"
						variant="primary"
						size="lg"
						className="auth-primary"
						block
						loading={busy}
						disabled={!code.trim() || expired}
					>
						{t("auth.inviteActivation.join")}
					</Button>
					<Button type="button" variant="link" disabled={busy} onClick={onSwitchAccount}>
						{t(expired ? "auth.inviteActivation.verifyAgain" : "auth.inviteActivation.switchAccount")}
					</Button>
				</AuthActions>
			</AuthStack>
		</form>
	);
}
