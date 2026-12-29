import { AuthActions, AuthStack, AuthTitle } from "@yonder/auth-presentation";
import type { DeviceInfo, MeResponse } from "@yonder/protocol";
import { Button, Field, PasswordField, PhoneField } from "@yonder/ui-components";
import { clearInvite, readInvite, useApi, useData } from "@yonder/ui-data";
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { FailureMessage, Translate } from "../hooks/describe-failure.ts";
import { describeFailure } from "../hooks/describe-failure.ts";
import { readInviteVerification, storeInviteVerification } from "../hooks/invite-verification.ts";
import { COUNTRY_CODES, DEFAULT_COUNTRY_CODE, formatNational, isValidE164, toE164 } from "../hooks/phone.ts";
import { InviteActivationForm } from "./invite-activation-form.tsx";
import { SignInCodeField } from "./sign-in-code-field.tsx";

export type AuthMode = "code" | "password";

const InternalFill =
	import.meta.env.VITE_YONDER_ENVIRONMENT === "internal" ? lazy(() => import("../../../internal/fill.tsx")) : null;

export interface SignInFormProps {
	/** Some development sessions omit the account snapshot. */
	onSignedIn: (result: { isNewAccount: boolean; accessToken: string; refreshToken?: string; me?: MeResponse }) => void;
	/** The device description sent with the sign-in, for the sessions list. */
	device: DeviceInfo;
	initialMode?: AuthMode;
	onOpenLegal?: (document: "terms" | "privacy", trigger: HTMLAnchorElement) => void;
	onForgotPassword?: (() => void) | undefined;
	renderAlternative?: (options: { disabled: boolean }) => ReactNode;
	/** Dev/test-only: when provided and phone is empty, clicking the primary button signs straight in. */
	onDevOneTapSignIn?: (() => Promise<void> | void) | undefined;
}

/**
 * The sign-in screen: one page, two ways in. There is no separate registration form — a new number
 * creates the account as it signs in (11 第七节).
 */
export function SignInForm(props: SignInFormProps) {
	if (!InternalFill) return <RegularSignInForm {...props} />;
	return (
		<Suspense fallback={null}>
			<InternalFill device={props.device} onSignedIn={props.onSignedIn} />
		</Suspense>
	);
}

function RegularSignInForm({
	onSignedIn,
	device,
	initialMode = "code",
	onForgotPassword,
	renderAlternative,
	onDevOneTapSignIn,
}: SignInFormProps) {
	const { t } = useTranslation();
	const api = useApi();
	const { storage } = useData();
	const [inviteCode] = useState(() => readInvite(storage));
	const [inviteTicket, setInviteTicket] = useState(readInviteVerification);

	const [mode, setMode] = useState<AuthMode>(initialMode);
	const [countryCode, setCountryCode] = useState(DEFAULT_COUNTRY_CODE);
	const [phoneInput, setPhoneInput] = useState("");
	const [code, setCode] = useState("");
	const [password, setPassword] = useState("");
	const [stage, setStage] = useState<"phone" | "code">("phone");
	const [sending, setSending] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [failure, setFailure] = useState<FailureMessage | null>(null);
	const [maskedTarget, setMaskedTarget] = useState("");
	const [retryAt, setRetryAt] = useState<number | null>(null);
	const [secondsLeft, setSecondsLeft] = useState(0);

	const target = toE164(countryCode, phoneInput);
	const phoneValid = isValidE164(target);

	// One countdown, driven by the timestamp the server answered with rather than a local guess.
	useEffect(() => {
		if (retryAt === null) return;
		const tick = () => {
			const remaining = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
			setSecondsLeft(remaining);
			if (remaining === 0) setRetryAt(null);
		};
		tick();
		const timer = setInterval(tick, 1000);
		return () => clearInterval(timer);
	}, [retryAt]);

	const canDevOneTap = Boolean(onDevOneTapSignIn) && phoneInput.trim() === "";

	const submitDevOneTap = useCallback(async () => {
		if (!onDevOneTapSignIn) return;
		setFailure(null);
		setSubmitting(true);
		try {
			await onDevOneTapSignIn();
		} catch (error) {
			setFailure({ text: error instanceof Error ? error.message : "免密登录测试账号失败" });
		} finally {
			setSubmitting(false);
		}
	}, [onDevOneTapSignIn]);

	const sendCode = useCallback(async () => {
		if (canDevOneTap) {
			await submitDevOneTap();
			return;
		}
		setFailure(null);
		if (!phoneValid) {
			setFailure({ text: t("auth.errors.invalidPhone"), field: "target" });
			return;
		}
		setSending(true);
		try {
			const response = await api.sendCode({ channel: "sms", target, purpose: "sign_in" });
			setMaskedTarget(response.maskedTarget);
			setRetryAt(Date.now() + response.retryAfter * 1000);
			setStage("code");
		} catch (error) {
			setFailure(describeFailure(error, t as unknown as Translate));
		} finally {
			setSending(false);
		}
	}, [api, canDevOneTap, phoneValid, submitDevOneTap, t, target]);

	const submit = useCallback(
		async (submittedCode?: string) => {
			setFailure(null);
			setSubmitting(true);
			try {
				const storedInvite = readInvite(storage);
				const result = await api.signIn({
					channel: "sms",
					target,
					code: submittedCode ?? code,
					...(storedInvite ? { inviteCode: storedInvite } : {}),
					inviteFlow: true,
					agreeTerms: true,
					device,
				});
				if ("status" in result) {
					storeInviteVerification(result);
					setInviteTicket(result.ticket);
					return;
				}
				clearInvite(storage);
				onSignedIn(result);
			} catch (error) {
				const described = describeFailure(error, t as unknown as Translate);
				setFailure(described);
				// Only a rejected code is worth clearing; anything else leaves the digits in place.
				if (described.field === "code") setCode("");
			} finally {
				setSubmitting(false);
			}
		},
		[api, code, device, onSignedIn, storage, t, target],
	);

	const submitPassword = useCallback(async () => {
		if (canDevOneTap && password.trim() === "") {
			await submitDevOneTap();
			return;
		}
		setFailure(null);
		setSubmitting(true);
		try {
			const result = await api.signInWithPassword({ target, password, device });
			clearInvite(storage);
			onSignedIn(result);
		} catch (error) {
			setFailure(describeFailure(error, t as unknown as Translate));
		} finally {
			setSubmitting(false);
		}
	}, [api, canDevOneTap, device, onSignedIn, password, storage, submitDevOneTap, t, target]);

	if (inviteTicket) {
		return (
			<InviteActivationForm
				ticket={inviteTicket}
				prefill={inviteCode}
				device={device}
				onSignedIn={(result) => {
					storeInviteVerification(null);
					clearInvite(storage);
					onSignedIn(result);
				}}
				onSwitchAccount={() => {
					storeInviteVerification(null);
					setInviteTicket(null);
					setStage("phone");
					setPhoneInput("");
					setCode("");
					setRetryAt(null);
				}}
			/>
		);
	}

	return (
		<form
			className="sign-in-form"
			onSubmit={(event) => {
				event.preventDefault();
				if (mode === "password") void submitPassword();
				else if (stage === "phone") void sendCode();
				else void submit();
			}}
		>
			<AuthStack as="div">
				<AuthTitle as="h1">{t("auth.signInTitle")}</AuthTitle>

				<Field
					label={t("auth.phoneLabel")}
					htmlFor="sign-in-phone"
					error={failure?.field === "target" ? failure.text : undefined}
				>
					<PhoneField
						id="sign-in-phone"
						type="tel"
						inputMode="tel"
						autoComplete="tel-national"
						placeholder={t("auth.phonePlaceholder")}
						value={stage === "phone" ? formatNational(phoneInput) : maskedTarget}
						onChange={(event) => setPhoneInput(event.target.value)}
						countryCode={countryCode}
						onCountryCodeChange={setCountryCode}
						countryLabel={t("auth.countryLabel")}
						countries={COUNTRY_CODES.map(({ code: country }) => ({
							code: country,
							label: `${t(`auth.countries.${country}`)} ${country}`,
						}))}
						fieldSize="lg"
						disabled={stage === "code"}
						invalid={failure?.field === "target"}
						aria-describedby={failure?.field === "target" ? "sign-in-phone-hint" : undefined}
					/>
				</Field>

				{mode === "password" ? (
					<Field
						label={t("auth.passwordLabel")}
						htmlFor="sign-in-password"
						error={failure?.field === "password" ? failure.text : undefined}
					>
						<PasswordField
							id="sign-in-password"
							showLabel={t("auth.showPassword")}
							hideLabel={t("auth.hidePassword")}
							placeholder={t("auth.passwordPlaceholder")}
							fieldSize="lg"
							autoComplete="current-password"
							value={password}
							onChange={(event) => setPassword(event.target.value)}
							invalid={failure?.field === "password"}
						/>
					</Field>
				) : stage === "code" ? (
					<SignInCodeField
						code={code}
						onChange={setCode}
						onSubmit={submit}
						onResend={sendCode}
						secondsLeft={secondsLeft}
						sending={sending}
						submitting={submitting}
						failure={failure}
					/>
				) : null}

				{failure && !failure.field ? (
					<p
						role="alert"
						className="rounded-[var(--radius-control-sm)] bg-[var(--color-bg-subtle)] px-[var(--spacing-3)] py-[var(--spacing-2)] text-caption text-[var(--color-danger)]"
					>
						{failure.text}
					</p>
				) : null}

				<AuthActions as="div">
					{mode === "password" ? (
						<Button type="submit" variant="primary" size="lg" className="auth-primary" block loading={submitting}>
							{t("auth.submitCode")}
						</Button>
					) : stage === "phone" ? (
						<Button
							type="button"
							variant="primary"
							size="lg"
							className="auth-primary"
							block
							loading={sending || submitting}
							onClick={() => void sendCode()}
						>
							{canDevOneTap
								? submitting
									? "正在登录…"
									: "直接登录（测试账号）"
								: sending
									? t("auth.sendingCode")
									: t("auth.sendCode")}
						</Button>
					) : (
						<Button
							type="submit"
							variant="primary"
							size="lg"
							className="auth-primary"
							block
							loading={submitting}
							disabled={code.length !== 6}
						>
							{submitting ? t("auth.submitting") : t("auth.submitCode")}
						</Button>
					)}
				</AuthActions>
				<div className="sign-in-switch flex items-center justify-between gap-[var(--spacing-3)]">
					<Button
						variant="link"
						size="sm"
						onClick={() => {
							setMode(mode === "code" ? "password" : "code");
							setFailure(null);
							setStage("phone");
						}}
					>
						{mode === "code" ? t("auth.usePassword") : t("auth.useCode")}
					</Button>
					{mode === "password" && onForgotPassword ? (
						<Button
							variant="link"
							size="sm"
							className="text-[var(--color-text-secondary)]! enabled:hover:text-[var(--color-text-primary)]!"
							onClick={onForgotPassword}
						>
							{t("auth.forgotPassword")}
						</Button>
					) : null}
				</div>
				{renderAlternative?.({ disabled: sending || submitting })}
			</AuthStack>
		</form>
	);
}
