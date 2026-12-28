import type { MeResponse, UpdateMeRequest } from "@yonder/protocol";
import { Avatar, Button, TextField } from "@yonder/ui-components";
import { AvatarImageTooLargeError, useMe, useUpdateMe, useUploadAvatar } from "@yonder/ui-data";
import { Camera, ChevronRight, X } from "lucide-react";
import { type ComponentProps, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

function ProfileAvatarButton({ children, label, ...props }: ComponentProps<"button"> & { label: string }) {
	return (
		<button
			type="button"
			className="group flex flex-col items-center gap-2 text-caption text-[var(--color-text-primary)]"
			{...props}
		>
			<span className="relative block size-20 [@media(max-height:600px)]:size-16 motion-safe:transition-transform motion-safe:group-hover:scale-[1.03]">
				{children}
				<span
					aria-hidden="true"
					className="absolute bottom-0 end-0 grid size-6 place-items-center rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] shadow-sm"
				>
					<Camera size={13} />
				</span>
			</span>
			<span className="group-hover:underline underline-offset-4">{label}</span>
		</button>
	);
}

interface ProfileEditorProps {
	onDirtyChange?: ((dirty: boolean) => void) | undefined;
}

export function ProfileEditor(props: ProfileEditorProps) {
	const { t } = useTranslation();
	const me = useMe();
	if (me.data) return <ProfileForm key={me.data.member.id} me={me.data} {...props} />;
	return (
		<div className="flex flex-col items-center gap-3">
			{me.isError ? (
				<>
					<p role="alert">{t("profile.loadFailed")}</p>
					<Button onClick={() => void me.refetch()}>{t("app.retry")}</Button>
				</>
			) : (
				<p role="status">{t("app.loading")}</p>
			)}
		</div>
	);
}

const TYPES = ["image/png", "image/jpeg", "image/webp"];
const daysInMonth = (month: string) => (month ? new Date(2000, Number(month), 0).getDate() : 31);

function Birthday({ value, change }: { value: string; change: (value: string) => void }) {
	const { t, i18n } = useTranslation();
	const [open, setOpen] = useState(false);
	const toggle = useRef<HTMLButtonElement>(null);
	const id = useId();
	const [month = "", day = ""] = value.split("-");
	const summary =
		month && day
			? new Intl.DateTimeFormat(i18n.language, { month: "short", day: "numeric" }).format(
					new Date(2000, Number(month) - 1, Number(day)),
				)
			: t("profile.birthdayHint");
	function picker(unit: "month" | "day", count: number, selected: string, select: (next: string) => void) {
		const label = t(unit === "month" ? "profile.month" : "profile.day");
		return (
			<select
				className="min-h-[max(44px,var(--hit-target))] w-full min-w-0 rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)] px-3 text-body"
				aria-label={label}
				value={selected}
				onChange={(event) => select(event.target.value)}
			>
				<option value="">{label}</option>
				{Array.from({ length: count }, (_, i) => i + 1).map((n) => (
					<option key={n} value={String(n).padStart(2, "0")}>
						{t(unit === "month" ? "profile.monthNumber" : "profile.dayNumber", { value: n })}
					</option>
				))}
			</select>
		);
	}
	return (
		<div>
			<div className="flex items-center">
				<button
					type="button"
					ref={toggle}
					aria-expanded={open}
					aria-controls={id}
					aria-label={t("profile.birthday")}
					aria-describedby={`${id}-value`}
					onClick={() => setOpen(!open)}
					className="flex min-h-[max(44px,var(--hit-target))] flex-1 items-center gap-2 text-caption text-[var(--color-text-secondary)]"
				>
					<span className="font-medium">{t("profile.birthday")}</span>
					<span
						id={`${id}-value`}
						className={
							month && day
								? "ms-auto text-body text-[var(--color-text-primary)]"
								: "ms-auto text-[var(--color-text-tertiary)]"
						}
					>
						{summary}
					</span>
					<ChevronRight size={16} aria-hidden="true" className={open ? "rotate-90" : undefined} />
				</button>
				{value && (
					<button
						type="button"
						className="grid size-11 shrink-0 place-items-center text-[var(--color-text-secondary)]"
						aria-label={t("profile.clearBirthday")}
						title={t("profile.clearBirthday")}
						onClick={() => {
							change("");
							toggle.current?.focus({ preventScroll: true });
						}}
					>
						<X size={16} aria-hidden="true" />
					</button>
				)}
			</div>
			<div id={id} hidden={!open}>
				<div className="grid grid-cols-2 gap-3">
					{picker("month", 12, month, (next) => change(`${next}-${Number(day) > daysInMonth(next) ? "" : day}`))}
					{picker("day", daysInMonth(month), day, (next) => change(`${month}-${next}`))}
				</div>
			</div>
		</div>
	);
}

function ProfileForm({ me, onDirtyChange }: ProfileEditorProps & { me: MeResponse }) {
	const { t } = useTranslation();
	const update = useUpdateMe();
	const upload = useUploadAvatar();
	const input = useRef<HTMLInputElement>(null);
	const person = me.member;
	const [name, setName] = useState<string | null>(null);
	const [date, setDate] = useState<string | null>(null);
	const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
	const [error, setError] = useState("");
	const [saving, setSaving] = useState(false);
	const [saved, setSaved] = useState(false);
	const displayName = (name ?? person.displayName).trim();
	const birthday = date ?? me.birthday ?? "";
	const renamed = displayName !== person.displayName;
	const changedDate = me.birthday !== undefined && birthday !== (me.birthday ?? "");
	const dirty = renamed || changedDate || Boolean(photo);
	useEffect(
		() => () => {
			if (photo) URL.revokeObjectURL(photo.url);
		},
		[photo],
	);
	useEffect(() => {
		onDirtyChange?.(dirty || saving);
		return () => onDirtyChange?.(false);
	}, [dirty, saving, onDirtyChange]);

	function edit() {
		setError("");
		setSaved(false);
	}
	async function submit() {
		if (saving) return;
		edit();
		if (renamed && !displayName) return setError(t("profile.nameRequired"));
		if (renamed && [...displayName].length > 40) return setError(t("profile.nameTooLong"));
		if (changedDate && birthday && !/^\d{2}-\d{2}$/.test(birthday)) return setError(t("profile.birthdayIncomplete"));
		setSaving(true);
		try {
			if (renamed || changedDate) {
				const patch: UpdateMeRequest = {};
				if (renamed) patch.displayName = displayName;
				if (changedDate) patch.birthday = birthday || null;
				const result = await update.mutateAsync(patch);
				if (changedDate && result.birthday !== patch.birthday) return setError(t("profile.saveFailed"));
				setName(null);
				setDate(null);
			}
			if (photo) {
				try {
					await upload.mutateAsync(photo.file);
					setPhoto(null);
				} catch (cause) {
					const reason = t(
						cause instanceof AvatarImageTooLargeError ? "profile.avatarTooLarge" : "profile.uploadFailed",
					);
					return setError((renamed || changedDate ? `${t("profile.partial")} ` : "") + reason);
				}
			}
			setSaved(true);
		} catch {
			return setError(t("profile.saveFailed"));
		} finally {
			setSaving(false);
		}
	}

	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
		>
			<fieldset disabled={saving} className="flex min-w-0 flex-col gap-4 [@media(max-height:600px)]:gap-2">
				<div className="flex flex-col items-center gap-1">
					<ProfileAvatarButton
						onClick={() => input.current?.click()}
						label={t(photo || person.avatarUrl ? "profile.changeAvatar" : "profile.setAvatar")}
					>
						<Avatar
							name={displayName || person.displayName}
							src={photo?.url ?? person.avatarUrl}
							size={80}
							className="size-full!"
						/>
					</ProfileAvatarButton>
					{photo && (
						<Button
							variant="ghost"
							size="sm"
							type="button"
							onClick={() => {
								edit();
								setPhoto(null);
							}}
						>
							{t("profile.undoAvatar")}
						</Button>
					)}
					<p className="text-caption text-[var(--color-text-secondary)]">@{person.handle}</p>
					<input
						hidden
						type="file"
						ref={input}
						accept={TYPES.join(",")}
						aria-label={t("profile.avatar")}
						onChange={(event) => {
							const file = event.target.files?.[0];
							event.target.value = "";
							if (!file) return;
							edit();
							if (!TYPES.includes(file.type)) return setError(t("profile.avatarWrongType"));
							setPhoto({ file, url: URL.createObjectURL(file) });
						}}
					/>
				</div>
				<TextField
					label={t("profile.name")}
					action={<span className="text-caption text-[var(--color-text-tertiary)]">{t("profile.nameHint")}</span>}
					fieldSize="lg"
					autoComplete="nickname"
					value={name ?? person.displayName}
					placeholder={t("profile.namePlaceholder")}
					onChange={(event) => {
						edit();
						setName(event.target.value);
					}}
				/>
				{me.birthday !== undefined && (
					<Birthday
						value={birthday}
						change={(value) => {
							edit();
							setDate(value === "-" ? "" : value);
						}}
					/>
				)}
				{error && (
					<p role="alert" className="text-caption text-[var(--color-danger)]">
						{error}
					</p>
				)}
				{saved && (
					<p role="status" className="text-center text-caption">
						{t("profile.saved")}
					</p>
				)}
				<Button type="submit" variant="primary" size="lg" block disabled={!dirty} loading={saving}>
					{t("app.save")}
				</Button>
			</fieldset>
		</form>
	);
}
