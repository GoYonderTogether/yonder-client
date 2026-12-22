import { Avatar, cn, IconButton } from "@yonder/ui-components";
import { Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BOT_AVATAR_COLORS, BOT_AVATAR_MAX_BYTES, BOT_AVATAR_TYPES } from "./bot-defaults.ts";

export interface BotAvatarSheetValue {
	/** `""` means classic ink tile; `"1"`–`"6"` are preset theme colors. */
	color: string;
	avatarUrl: string | null;
}

export interface BotAvatarSheetProps {
	open: boolean;
	onClose: () => void;
	name: string;
	value: BotAvatarSheetValue;
	onSelectColor: (color: string) => void;
	onSelectFile: (file: File) => void;
	disabled?: boolean;
}

const PRESET_COLORS = ["", ...BOT_AVATAR_COLORS] as const;

const tileBase =
	"grid aspect-square w-full place-items-center rounded-[var(--radius-card)] border-2 p-1.5 focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]";
const tileInactive = "border-transparent bg-[var(--color-bg-subtle)] hover:border-[var(--color-border-strong)]";
const tileActive = "border-[var(--color-text-primary)] bg-[var(--color-bg-surface)]";

/**
 * Independent Dots-inspired avatar picker sheet.
 * Top: centered live preview + close button.
 * Body: balanced 4×2 grid (`+` upload tile + classic ink + 6 preset colors).
 * Selecting any preset immediately updates the preview and replaces any custom image.
 */
export function BotAvatarSheet({
	open,
	onClose,
	name,
	value,
	onSelectColor,
	onSelectFile,
	disabled = false,
}: BotAvatarSheetProps) {
	const { t } = useTranslation();
	const inputRef = useRef<HTMLInputElement>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [open, onClose]);

	if (!open) return null;

	const hasCustomImage = !!value.avatarUrl;
	const activeColor = hasCustomImage ? null : value.color || "";

	function handleFile(file: File) {
		if (!(BOT_AVATAR_TYPES as readonly string[]).includes(file.type)) {
			setError(t("bots.avatarWrongType"));
			return;
		}
		if (file.size > BOT_AVATAR_MAX_BYTES) {
			setError(t("bots.avatarTooLarge"));
			return;
		}
		setError(null);
		onSelectFile(file);
	}

	return (
		<div className="fixed inset-0 z-50 grid place-items-center p-4">
			<button
				type="button"
				tabIndex={-1}
				aria-label={t("app.close")}
				onClick={onClose}
				className="fixed inset-0 bg-black/25 backdrop-blur-[2px]"
			/>
			<div
				role="dialog"
				aria-modal="true"
				aria-label={t("setup.botAvatarEdit")}
				className="relative z-10 flex w-full max-w-[336px] flex-col items-center gap-[var(--spacing-6)] rounded-[var(--radius-panel)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-[var(--spacing-6)] shadow-[0_24px_60px_rgba(15,23,42,0.16)]"
			>
				<div className="absolute top-4 right-4">
					<IconButton
						size="sm"
						aria-label={t("app.close")}
						onClick={onClose}
						className="text-[var(--color-text-secondary)]"
					>
						<X size={18} aria-hidden="true" />
					</IconButton>
				</div>

				<div className="pt-[var(--spacing-3)]">
					<Avatar
						name={name}
						src={value.avatarUrl}
						color={hasCustomImage ? undefined : value.color || undefined}
						kind="bot"
						size={80}
					/>
				</div>

				<fieldset disabled={disabled} className="grid w-full grid-cols-4 gap-3" aria-label={t("bots.avatarSection")}>
					<button
						type="button"
						aria-label={t("bots.changeAvatar")}
						aria-pressed={hasCustomImage}
						onClick={() => inputRef.current?.click()}
						className={cn(tileBase, hasCustomImage ? tileActive : tileInactive)}
					>
						{hasCustomImage ? (
							<Avatar
								name={name}
								src={value.avatarUrl}
								kind="bot"
								size={48}
								className="size-full rounded-[var(--radius-control)]"
							/>
						) : (
							<Plus size={22} className="text-[var(--color-text-secondary)]" aria-hidden="true" />
						)}
					</button>

					{PRESET_COLORS.map((color) => {
						const pressed = activeColor === color;
						const label = color ? t(`bots.color${color}`) : t("bots.classicAvatar");
						return (
							<button
								key={color || "classic"}
								type="button"
								aria-label={label}
								aria-pressed={pressed}
								onClick={() => {
									setError(null);
									onSelectColor(color);
								}}
								className={cn(tileBase, pressed ? tileActive : tileInactive)}
							>
								<Avatar
									name={name}
									kind="bot"
									color={color || undefined}
									size={48}
									className="size-full rounded-[var(--radius-control)]"
								/>
							</button>
						);
					})}
				</fieldset>

				<input
					ref={inputRef}
					type="file"
					accept={BOT_AVATAR_TYPES.join(",")}
					hidden
					aria-label={t("bots.avatar")}
					onChange={(event) => {
						const file = event.target.files?.[0];
						if (file) handleFile(file);
						event.target.value = "";
					}}
				/>

				{error ? (
					<p role="alert" className="-mt-3 text-caption text-[var(--color-danger)]">
						{error}
					</p>
				) : null}
			</div>
		</div>
	);
}
