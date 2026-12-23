import { AuthActions, AuthStack, AuthTitle } from "@yonder/auth-presentation";
import { Button, Field, TextInput } from "@yonder/ui-components";
import { clearInvite, useApi, useData } from "@yonder/ui-data";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { describeFailure, type Translate } from "../features/auth/hooks/describe-failure.ts";
import { readInviteVerification, storeInviteVerification } from "../features/auth/hooks/invite-verification.ts";
import { toE164 } from "../features/auth/hooks/phone.ts";
import { InviteActivationForm } from "../features/auth/views/invite-activation-form.tsx";
import type { SignInFormProps } from "../features/auth/views/sign-in-form.tsx";
import { activeSession } from "./session.ts";

export default function InternalFill({ device, onSignedIn }: Pick<SignInFormProps, "device" | "onSignedIn">) {
	const { t, i18n } = useTranslation();
	const zh = i18n.language.startsWith("zh");
	const api = useApi();
	const { storage } = useData();
	const [ticket, setTicket] = useState(readInviteVerification);
	const [suggestion, setSuggestion] = useState("");
	const [phone, setPhone] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const form = useRef<HTMLFormElement>(null);
	const pending = useRef(false);
	const reset = zh ? "请在内测浮窗中重置账号。" : "Reset the account in the test panel.";

	useEffect(() => {
		let live = true;
		void activeSession.refresh?.().then((state) => {
			if (!live || !state) return;
			setSuggestion(state.invite ?? "");
			if (state.target) setPhone(state.target);
			else setError(reset);
		});
		return () => {
			live = false;
		};
	}, [reset]);

	async function login() {
		if (pending.current) return;
		pending.current = true;
		setBusy(true);
		setError("");
		try {
			const initial = await activeSession.refresh?.();
			if (!form.current || !initial) return;
			const { generation, target } = initial;
			if (!target) return setError(reset);
			if (toE164("+1", phone) !== target) {
				setPhone(target);
				return setError(
					zh ? "只能使用当前测试手机号，已为你恢复。" : "Use the current test number. It has been restored.",
				);
			}
			// The isolated gateway captures this challenge in memory. Never use a typed number as the destination.
			if (!initial.code) await api.sendCode({ channel: "sms", target, purpose: "sign_in" });
			if (!form.current) return;
			const state = await activeSession.refresh?.();
			if (!form.current || !state) return;
			if (state.generation !== generation || state.target !== target || !state.code) {
				return setError(zh ? "测试账号已变化，请重试。" : "Test account changed. Try again.");
			}
			const response = await api.signIn({
				channel: "sms",
				target,
				code: state.code,
				inviteFlow: true,
				agreeTerms: true,
				device,
			});
			if (!form.current) return;
			if ("status" in response) {
				storeInviteVerification(response);
				setTicket(response.ticket);
				setSuggestion(state.invite ?? "");
				return;
			}
			clearInvite(storage);
			onSignedIn(response);
		} catch (e) {
			setError(describeFailure(e, t as unknown as Translate).text);
		} finally {
			pending.current = false;
			setBusy(false);
		}
	}

	if (ticket)
		return (
			<InviteActivationForm
				ticket={ticket}
				device={device}
				prefill={null}
				onSwitchAccount={() => {
					storeInviteVerification(null);
					setTicket(null);
				}}
				onSignedIn={(result) => {
					storeInviteVerification(null);
					clearInvite(storage);
					onSignedIn(result);
				}}
				renderSuggestion={(fill, disabled) =>
					suggestion ? (
						<div className="flex items-center justify-between gap-2">
							<span className="font-mono text-caption">{suggestion}</span>
							<Button type="button" variant="link" size="sm" disabled={disabled} onClick={() => fill(suggestion)}>
								{zh ? "填入邀请码" : "Fill invite code"}
							</Button>
						</div>
					) : null
				}
			/>
		);

	return (
		<form
			ref={form}
			className="[&+button]:hidden"
			onSubmit={(event) => {
				event.preventDefault();
				void login();
			}}
		>
			<AuthStack as="div">
				<AuthTitle as="h1">{t("auth.signInTitle")}</AuthTitle>
				<Field label={zh ? "测试手机号" : "Test phone number"} htmlFor="sign-in-phone" error={error || undefined}>
					<TextInput
						id="sign-in-phone"
						type="tel"
						inputMode="tel"
						autoComplete="off"
						className="auth-control"
						fieldSize="lg"
						value={phone}
						disabled={busy}
						onChange={(event) => {
							setPhone(event.target.value);
							setError("");
						}}
					/>
				</Field>
				<AuthActions as="div">
					<Button
						type="submit"
						variant="primary"
						size="lg"
						className="auth-primary"
						block
						loading={busy}
						disabled={!phone.trim()}
					>
						{zh ? "直接登录" : "Sign in directly"}
					</Button>
				</AuthActions>
			</AuthStack>
		</form>
	);
}
