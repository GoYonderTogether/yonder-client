import { Avatar, Button } from "@yonder/ui-components";
import { Overlay, type OverlayProps, useLayoutMode, useShellChrome } from "@yonder/ui-shell";
import { ImagePlus } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BOT_AVATAR_COLORS, BOT_AVATAR_MAX_BYTES, BOT_AVATAR_TYPES } from "./bot-defaults.ts";
import { useAvatarChoice } from "./use-bot-avatar-draft.ts";

export interface BotAvatarSheetValue {
	/** `""` means classic ink tile; `"1"`–`"6"` are preset theme colors. */
	color: string;
	avatarUrl: string | null;
}

export interface BotAvatarSheetProps {
	open: boolean;
	theme?: OverlayProps["theme"];
	onClose: () => void;
	name: string;
	value: BotAvatarSheetValue;
	onSelectColor: (color: string) => void;
	onSelectFile: (file: File) => void;
	disabled?: boolean;
}

const PRESET_COLORS = ["", ...BOT_AVATAR_COLORS] as const;

export function BotAvatarSheet(props: BotAvatarSheetProps) {
	const { t } = useTranslation();
	const mode = useLayoutMode(useRef(document.documentElement), undefined, useShellChrome().desktop);
	return (
		<Overlay
			open={props.open}
			theme={props.theme}
			onClose={props.onClose}
			title={t("bots.editAvatar")}
			mode={mode}
			size="small"
			mobilePresentation="sheet"
			closeLabel={t("app.close")}
		>
			<AvatarOptions {...props} />
		</Overlay>
	);
}

function AvatarOptions({ name, value, disabled, onClose, onSelectColor, onSelectFile }: BotAvatarSheetProps) {
	const { t } = useTranslation();
	const input = useRef<HTMLInputElement>(null);
	const [error, setError] = useState<string | null>(null);
	const draft = useAvatarChoice(value);
	const { color, avatarUrl } = draft.value;
	function choose(file: File) {
		if (!(BOT_AVATAR_TYPES as readonly string[]).includes(file.type)) return setError(t("bots.avatarWrongType"));
		if (file.size > BOT_AVATAR_MAX_BYTES) return setError(t("bots.avatarTooLarge"));
		setError(null);
		draft.onSelectFile(file);
	}
	function apply() {
		if (typeof draft.choice === "object") onSelectFile(draft.choice.file);
		else if (typeof draft.choice === "string") onSelectColor(draft.choice);
		onClose();
	}
	return (
		<div className="mx-auto flex w-full max-w-sm flex-col items-center gap-6 px-5 pt-3 pb-6">
			<Avatar name={name} src={avatarUrl} color={color || undefined} kind="bot" size={80} className="size-24" />
			<fieldset disabled={disabled} aria-label={t("bots.avatarSection")} className="grid w-full min-w-0 grid-cols-7">
				{PRESET_COLORS.map((preset) => {
					const label = preset ? t(`bots.color${preset}`) : t("bots.classicAvatar");
					return (
						<button
							key={preset}
							type="button"
							aria-label={label}
							title={label}
							aria-pressed={!avatarUrl && color === preset}
							onClick={() => {
								setError(null);
								draft.onSelectColor(preset);
							}}
							className="grid aspect-square w-full place-items-center rounded-full border-2 border-transparent p-1 transition-colors enabled:hover:border-[var(--color-border-strong)] aria-pressed:border-[var(--color-text-primary)] aria-pressed:enabled:hover:border-[var(--color-text-primary)]"
						>
							<Avatar name={name} kind="bot" color={preset || undefined} size={32} className="size-full" />
						</button>
					);
				})}
			</fieldset>
			<div className="flex w-full flex-col gap-3">
				<input
					ref={input}
					type="file"
					hidden
					disabled={disabled}
					accept={BOT_AVATAR_TYPES.join(",")}
					aria-label={t("bots.avatar")}
					onChange={(event) => {
						const file = event.target.files?.[0];
						if (file) choose(file);
						event.target.value = "";
					}}
				/>
				<Button
					type="button"
					variant="secondary"
					size="lg"
					block
					pill
					disabled={disabled}
					onClick={() => input.current?.click()}
				>
					<ImagePlus size={18} aria-hidden="true" /> {t("bots.changeAvatar")}
				</Button>
				{error && (
					<p role="alert" className="text-center text-caption text-[var(--color-danger)]">
						{error}
					</p>
				)}
				<Button
					type="button"
					variant="primary"
					size="lg"
					block
					pill
					disabled={disabled}
					className="bg-[var(--color-text-primary)]! text-[var(--color-bg-base)]! enabled:hover:opacity-90"
					onClick={apply}
				>
					{t("app.done")}
				</Button>
			</div>
		</div>
	);
}
