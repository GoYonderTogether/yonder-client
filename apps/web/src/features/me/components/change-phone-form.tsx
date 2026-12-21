import { Button, CodeField, Field, FormSection, TextInput } from "@yonder/ui-components";
import { useMe, usePhoneChange } from "@yonder/ui-data";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { describeAccountFailure, type Translate } from "./account-failure.ts";

export interface ChangePhoneFormProps {
	onDone: () => void;
}

/**
 * Changing the sign-in phone number takes two proofs: a code sent to the number the account has now
 * and a code sent to the new one. The number is typed in full with the country code (+86…), like
 * everywhere else a number is typed.
 */
export function ChangePhoneForm({ onDone }: ChangePhoneFormProps) {
	const { t } = useTranslation();
	const me = useMe();
	const { sendCode, change } = usePhoneChange();
	const sms = me.data?.signInMethods.find((method) => method.channel === "sms");
	const currentLabel = t("me.phoneChange.currentCode", { masked: sms?.channel === "sms" ? sms.masked : "" });
	const [currentSent, setCurrentSent] = useState<string | null>(null);
	const [newSent, setNewSent] = useState<string | null>(null);
	const [newTarget, setNewTarget] = useState("+86");
	const [currentCode, setCurrentCode] = useState("");
	const [newCode, setNewCode] = useState("");
	const [error, setError] = useState<{ text: string; field?: string } | null>(null);
	const phone = newTarget.replace(/\s/g, "");
	const validPhone = /^\+[1-9]\d{6,14}$/.test(phone);
	const busy = sendCode.isPending || change.isPending;
	const [next, setNext] = useState(false);
	const ready = !!currentSent && currentCode.length === 6;
	const canSubmit = !busy && ready && (!next || (validPhone && !!newSent && newCode.length === 6));
	const fail = (failure: unknown) => setError(describeAccountFailure(failure, t as unknown as Translate));

	return (
		<form
			className="flex w-full max-w-[400px] flex-col gap-[var(--spacing-6)]"
			onSubmit={(event) => {
				event.preventDefault();
				if (!canSubmit) return;
				setError(null);
				if (!next) {
					setNext(true);
					return;
				}
				change.mutate({ currentCode, newTarget: phone, newCode }, { onSuccess: onDone, onError: fail });
			}}
		>
			{!next ? (
				<FormSection title={currentLabel} footer={t("me.phoneChange.intro")}>
					<div className="flex flex-col gap-[var(--spacing-3)]">
						<Button
							type="button"
							variant={currentSent ? "secondary" : "primary"}
							disabled={busy}
							loading={sendCode.isPending && sendCode.variables === undefined}
							onClick={() => {
								setError(null);
								sendCode.mutate(undefined, {
									onSuccess: (response) => {
										setCurrentCode("");
										setCurrentSent(response.maskedTarget);
									},
									onError: fail,
								});
							}}
						>
							{t("me.phoneChange.sendCurrent")}
						</Button>
						{currentSent ? (
							<p className="text-caption text-[var(--color-text-tertiary)]">
								{t("me.phoneChange.sentTo", { masked: currentSent })}
							</p>
						) : null}
						{currentSent && (
							<CodeField
								autoFocus
								id="current-phone-code"
								label={currentLabel}
								value={currentCode}
								onChange={setCurrentCode}
							/>
						)}
					</div>
				</FormSection>
			) : (
				<FormSection>
					<div className="flex flex-col gap-[var(--spacing-3)]">
						<Field
							label={t("me.phoneChange.newTarget")}
							htmlFor="new-phone"
							error={error?.field === "target" ? error.text : undefined}
						>
							<TextInput
								id="new-phone"
								value={newTarget}
								disabled={busy}
								onChange={(event) => {
									setNewTarget(event.target.value);
									setNewSent(null);
									setNewCode("");
									setError(null);
								}}
								inputMode="tel"
								autoComplete="tel"
								invalid={error?.field === "target"}
							/>
						</Field>
						<Button
							type="button"
							variant={newSent ? "secondary" : "primary"}
							disabled={busy || !validPhone}
							loading={sendCode.isPending && sendCode.variables !== undefined}
							onClick={() => {
								setError(null);
								sendCode.mutate(phone, {
									onSuccess: (response) => {
										setNewCode("");
										setNewSent(response.maskedTarget);
									},
									onError: fail,
								});
							}}
						>
							{t("me.phoneChange.sendNew")}
						</Button>
						{newSent ? (
							<p className="text-caption text-[var(--color-text-tertiary)]">
								{t("me.phoneChange.sentTo", { masked: newSent })}
							</p>
						) : null}
						{newSent && (
							<Field label={t("me.phoneChange.newCode")} htmlFor="new-phone-code">
								<CodeField
									autoFocus
									id="new-phone-code"
									label={t("me.phoneChange.newCode")}
									value={newCode}
									onChange={setNewCode}
								/>
							</Field>
						)}
					</div>
				</FormSection>
			)}

			{error && (error.field !== "target" || !next) ? (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{error.text}
				</p>
			) : null}
			{(next ? newSent : currentSent) && (
				<Button variant="primary" type="submit" loading={change.isPending} disabled={!canSubmit}>
					{next ? t("me.phoneChange.submit") : t("me.phoneChange.next")}
				</Button>
			)}
			{next && (
				<Button
					type="button"
					variant="link"
					disabled={busy}
					onClick={() => {
						setError(null);
						setNext(false);
					}}
				>
					{t("me.phoneChange.previous")}
				</Button>
			)}
		</form>
	);
}
