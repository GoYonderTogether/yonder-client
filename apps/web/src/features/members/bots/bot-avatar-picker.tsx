import { Avatar, Button, cn, IconButton } from "@yonder/ui-components";
import { ChevronDown, ImagePlus, Palette, Shuffle, X } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BotArt } from "../../shared/bot-art.tsx";
import { BOT_AVATAR_LOOKS, type BotAvatarLook } from "../../shared/bot-avatar-art.ts";
import { BOT_AVATAR_COLORS, BOT_AVATAR_MAX_BYTES, BOT_AVATAR_TYPES } from "./bot-defaults.ts";

interface BotAvatarPickerProps {
	name: string;
	color: string;
	avatarUrl: string | null;
	look: BotAvatarLook | undefined;
	onColor: (color: string) => void;
	onFile: (file: File) => void;
	onLook: (look: BotAvatarLook | null) => void;
	onShuffle?: () => void;
	disabled: boolean;
}

const tile =
	"grid aspect-square w-full max-w-14 place-items-center rounded-[var(--radius-card)] border-2 border-transparent p-0.5 transition-colors enabled:hover:border-[var(--color-border-strong)] aria-pressed:border-[var(--color-text-primary)] aria-pressed:enabled:hover:border-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]";

export function BotAvatarPicker({
	name,
	color,
	avatarUrl,
	look,
	onColor,
	onFile,
	onLook,
	onShuffle,
	disabled,
}: BotAvatarPickerProps) {
	const { t } = useTranslation();
	const input = useRef<HTMLInputElement>(null);
	const [error, setError] = useState<string | null>(null);
	const [palette, setPalette] = useState(false);
	const selected = look ?? (!avatarUrl && !color ? "classic" : null);

	function choose(file: File) {
		if (!(BOT_AVATAR_TYPES as readonly string[]).includes(file.type)) return setError(t("bots.avatarWrongType"));
		if (file.size > BOT_AVATAR_MAX_BYTES) return setError(t("bots.avatarTooLarge"));
		setError(null);
		setPalette(false);
		onFile(file);
	}

	function pick(value: BotAvatarLook | null) {
		setError(null);
		setPalette(false);
		onLook(value);
	}

	return (
		<fieldset disabled={disabled} className="@container min-w-0" aria-label={t("bots.avatarSection")}>
			<div className="grid grid-cols-5 justify-items-center gap-1 @[27rem]:grid-cols-10">
				{BOT_AVATAR_LOOKS.map((value) => {
					const label = t(`bots.portraits.${value}`);
					return (
						<button
							key={value}
							type="button"
							title={label}
							aria-label={label}
							aria-pressed={value === selected}
							className={tile}
							onClick={() => pick(value)}
						>
							<span className="grid size-full rounded-[var(--radius-control)]">
								{value === "classic" ? (
									<Avatar name="Yonder" size={40} className="size-full" kind="bot" />
								) : (
									<BotArt look={value} />
								)}
							</span>
						</button>
					);
				})}
				<button
					type="button"
					className={tile}
					title={t("bots.changeAvatar")}
					aria-label={t("bots.changeAvatar")}
					aria-pressed={!!avatarUrl}
					onClick={() => input.current?.click()}
				>
					{avatarUrl ? (
						<Avatar name={name} src={avatarUrl} size={40} className="size-full" kind="bot" />
					) : (
						<span className="grid size-full place-items-center rounded-[var(--radius-control)] border border-dashed border-[var(--color-border-strong)] text-[var(--color-text-secondary)]">
							<ImagePlus size={20} aria-hidden="true" />
						</span>
					)}
				</button>
			</div>
			<input
				ref={input}
				type="file"
				accept={BOT_AVATAR_TYPES.join(",")}
				hidden
				aria-label={t("bots.avatar")}
				onChange={(event) => {
					const file = event.target.files?.[0];
					if (file) choose(file);
					event.target.value = "";
				}}
			/>
			<div className="mt-1 flex items-center justify-between">
				{look || avatarUrl ? (
					<Button variant="ghost" size="sm" className="text-[var(--color-text-secondary)]" onClick={() => pick(null)}>
						<X size={14} aria-hidden="true" />
						{t("bots.removeAvatar")}
					</Button>
				) : (
					<Button
						variant="ghost"
						size="sm"
						className="text-[var(--color-text-secondary)]"
						aria-expanded={palette}
						onClick={() => setPalette(!palette)}
					>
						{color ? (
							<Avatar name={name} size={24} kind="bot" color={color} />
						) : (
							<Palette size={16} aria-hidden="true" />
						)}
						{t("bots.avatarColor")}
						<ChevronDown size={14} className={cn(palette && "rotate-180")} aria-hidden="true" />
					</Button>
				)}
				{onShuffle && (
					<IconButton size="sm" aria-label={t("bots.shuffleName")} onClick={onShuffle}>
						<Shuffle size={16} aria-hidden="true" />
					</IconButton>
				)}
			</div>
			{palette && !look && !avatarUrl && (
				<div className="grid max-w-72 grid-cols-6">
					{BOT_AVATAR_COLORS.map((value) => (
						<button
							key={value}
							type="button"
							aria-label={t(`bots.color${value}`)}
							aria-pressed={value === color}
							className={tile}
							onClick={() => {
								setError(null);
								setPalette(false);
								onColor(value);
							}}
						>
							<Avatar name={name} kind="bot" color={value} size={32} className="size-full" />
						</button>
					))}
				</div>
			)}
			{error && (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{error}
				</p>
			)}
		</fieldset>
	);
}
