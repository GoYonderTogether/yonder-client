import type { MeResponse } from "@yonder/protocol";
import { Avatar } from "@yonder/ui-components";
import { AvatarImageTooLargeError, useMe, useUpdateMe, useUploadAvatar } from "@yonder/ui-data";
import { Camera, Pencil } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SetupFrame } from "./setup-frame.tsx";

interface PersonalSetupProps {
	initialStep?: 0 | 2;
	initialSkipped?: boolean;
	onDone: (skipped: boolean) => void;
}

export function PersonalSetup(props: PersonalSetupProps) {
	const { t } = useTranslation();
	const me = useMe();
	if (me.data) return <Questions key={me.data.member.id} {...props} me={me.data} />;
	return (
		<SetupFrame
			step={0}
			title={t("profile.askName")}
			onSkip={() => props.onDone(props.initialSkipped ?? true)}
			onSubmit={() => void me.refetch()}
			disabled={!me.isError}
			busy={false}
			error={me.isError ? t("profile.loadFailed") : null}
			action={me.isError ? t("app.retry") : t("app.loading")}
		>
			<span role="status">{!me.isError && t("app.loading")}</span>
		</SetupFrame>
	);
}

function focusQuestion(node: HTMLInputElement | null) {
	node?.focus({ preventScroll: true });
}

const types = ["image/png", "image/jpeg", "image/webp"];
const dateText = (digits: string) => (digits.length <= 2 ? digits : `${digits.slice(0, 2)} ${digits.slice(2)}`);
function validDay(digits: string) {
	const month = Number(digits.slice(0, 2));
	const day = Number(digits.slice(2));
	return month >= 1 && month <= 12 && day >= 1 && day <= new Date(2000, month, 0).getDate();
}

function Questions({ me, initialStep = 0, initialSkipped = true, onDone }: PersonalSetupProps & { me: MeResponse }) {
	const { t } = useTranslation();
	const update = useUpdateMe();
	const upload = useUploadAvatar();
	const picker = useRef<HTMLInputElement>(null);
	const hint = useId();
	const [step, setStep] = useState<0 | 1 | 2>(initialStep);
	const [skipped, setSkipped] = useState(initialStep === 0 || initialSkipped);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [name, setName] = useState<string | null>(null);
	const [date, setDate] = useState<string | null>(null);
	const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
	useEffect(
		() => () => {
			if (photo) URL.revokeObjectURL(photo.url);
		},
		[photo],
	);
	const saved = me.member.displayName;
	const nickname = name ?? (/^用户\d{5}$/.test(saved) || saved === me.member.handle ? "" : saved);
	const digits = date ?? me.birthday?.replace("-", "") ?? "";
	const src = photo?.url ?? me.member.avatarUrl;
	const invalid = step === 1 && digits.length === 4 && !validDay(digits);
	const disabled = step === 0 ? !nickname.trim() : step === 1 ? digits.length !== 4 || invalid : !src;
	const supported = me.birthday !== undefined;

	function move(next: 0 | 1 | 2) {
		setError(null);
		setStep(next);
	}
	function advance(skip: boolean) {
		if (!skip) setSkipped(false);
		if (step === 0) {
			setName(null);
			move(supported ? 1 : 2);
		} else if (step === 1) {
			setDate(null);
			move(2);
		} else {
			onDone(skip && skipped);
		}
	}
	async function save() {
		if (disabled || busy) return;
		if (step === 0 && [...nickname.trim()].length > 40) return setError(t("profile.nameTooLong"));
		setBusy(true);
		setError(null);
		try {
			if (step === 0 && nickname.trim() !== saved) {
				await update.mutateAsync({ displayName: nickname.trim() });
			} else if (step === 1) {
				const birthday = dateText(digits).replace(" ", "-");
				if (birthday !== me.birthday && (await update.mutateAsync({ birthday })).birthday !== birthday)
					return setError(t("profile.saveFailed"));
			} else if (step === 2 && photo) {
				await upload.mutateAsync(photo.file);
			}
			advance(false);
		} catch (cause) {
			setError(
				step !== 2
					? t("profile.saveFailed")
					: t(cause instanceof AvatarImageTooLargeError ? "profile.avatarTooLarge" : "profile.uploadFailed"),
			);
		} finally {
			setBusy(false);
		}
	}

	return (
		<SetupFrame
			step={step}
			title={step === 0 ? t("profile.askName") : step === 1 ? t("profile.askBirthday") : t("profile.askAvatar")}
			onBack={step === 0 ? undefined : () => move(step === 2 && supported ? 1 : 0)}
			onSkip={() => advance(true)}
			onSubmit={save}
			busy={busy}
			disabled={disabled}
			error={invalid ? t("profile.invalidBirthday") : error}
			action={t("setup.next")}
		>
			{step === 0 ? (
				<input
					key="nickname"
					className="setup-name"
					ref={focusQuestion}
					aria-label={t("profile.name")}
					aria-describedby={hint}
					autoComplete="nickname"
					enterKeyHint="next"
					value={nickname}
					disabled={busy}
					onFocus={(event) => event.currentTarget.select()}
					onChange={(event) => {
						setError(null);
						setName(event.target.value);
					}}
				/>
			) : step === 1 ? (
				<input
					key="birthday"
					className="w-full min-w-0 bg-transparent text-center text-[clamp(40px,11vw,54px)] font-semibold tabular-nums tracking-wide text-inherit outline-none placeholder:text-white/25"
					ref={focusQuestion}
					inputMode="numeric"
					enterKeyHint="next"
					autoComplete="off"
					aria-label={t("profile.birthday")}
					aria-describedby={hint}
					placeholder={t("profile.birthdayFormat")}
					value={dateText(digits)}
					disabled={busy}
					aria-invalid={invalid || !!error}
					onFocus={(event) => event.currentTarget.select()}
					onPaste={(event) => {
						event.preventDefault();
						const value = event.clipboardData.getData("text").normalize("NFKC").trim();
						const parts = value.match(/^(\d{1,2})[./月 -]+(\d{1,2})日?$/);
						const next = parts
							? parts
									.slice(1)
									.map((part) => part.padStart(2, "0"))
									.join("")
							: value;
						if (!/^\d{4}$/.test(next)) {
							setDate("");
							setError(t("profile.invalidBirthday"));
							return;
						}
						setError(null);
						setDate(next);
					}}
					onChange={(event) => {
						const input = event.currentTarget;
						const value = input.value.normalize("NFKC");
						const next = value.replace(/\D/g, "");
						if (next.length > 4) return;
						const cursor = value.slice(0, input.selectionStart ?? value.length).replace(/\D/g, "").length;
						input.value = dateText(next);
						const offset = cursor + (cursor > 2 ? 1 : 0);
						input.setSelectionRange(offset, offset);
						setError(null);
						setDate(next);
					}}
				/>
			) : (
				<>
					<button
						type="button"
						disabled={busy}
						className="setup-portrait"
						aria-label={t(src ? "profile.changeAvatar" : "profile.setAvatar")}
						onClick={() => picker.current?.click()}
					>
						{src ? (
							<>
								<Avatar name={saved} src={src} size={80} className="size-full!" />
								<span className="setup-portrait-edit">
									<Pencil size={13} aria-hidden="true" />
								</span>
							</>
						) : (
							<span className="flex flex-col items-center gap-2 text-white/60">
								<Camera size={32} strokeWidth={1.6} aria-hidden="true" />
								<span className="text-caption">{t("profile.upload")}</span>
							</span>
						)}
					</button>
					<input
						hidden
						type="file"
						ref={picker}
						accept={types.join(",")}
						aria-label={t("profile.avatar")}
						disabled={busy}
						onChange={(event) => {
							const file = event.target.files?.[0];
							event.target.value = "";
							if (!file) return;
							if (!types.includes(file.type)) return setError(t("profile.avatarWrongType"));
							setError(null);
							setPhoto({ file, url: URL.createObjectURL(file) });
						}}
					/>
				</>
			)}
			<p id={hint} className="setup-hint">
				{step === 0 ? t("profile.publicName") : step === 1 ? t("profile.privateBirthday") : t("profile.publicAvatar")}
			</p>
		</SetupFrame>
	);
}
