import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { ArrowUp, Keyboard, Mic, Plus, TriangleAlert } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { useTranslation } from "react-i18next";
import { StorageLimitNotice } from "../features/me/index.ts";
import { MicrophoneRecovery } from "./voice-control.tsx";

const toolIcon = {
	className: "icon-scaled",
	size: ICON_SIZE.md,
	strokeWidth: ICON_STROKE.normal,
	"aria-hidden": true,
} as const;

export function ComposerAlerts({
	cacheFailed,
	error,
	micError,
	onGrantMic,
}: {
	cacheFailed?: boolean | undefined;
	error?: string | undefined;
	micError?: string | undefined;
	onGrantMic: () => void;
}) {
	const { t } = useTranslation();
	return (
		<>
			{[cacheFailed && "chat.cacheFailed", error, micError].map(
				(message) =>
					message && (
						<p
							key={message}
							role="alert"
							className="flex items-start gap-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]"
						>
							<TriangleAlert size={16} aria-hidden="true" className="shrink-0 text-[var(--color-danger)]" />
							{message === "chat.storageFull" ? <StorageLimitNotice /> : t(message)}
							{message === "chat.microphoneDenied" && <MicrophoneRecovery onGrant={onGrantMic} />}
						</p>
					),
			)}
		</>
	);
}

export function ComposerDropOverlay() {
	const { t } = useTranslation();
	return (
		<div className="composer-drop-hint" role="status">
			<Plus size={ICON_SIZE.lg} strokeWidth={ICON_STROKE.normal} aria-hidden="true" />
			{t("chat.dropFiles")}
		</div>
	);
}

export function ComposerMobileVoiceToggle({
	holdMode,
	disabled,
	onToggle,
}: {
	holdMode: boolean;
	disabled: boolean;
	onToggle: () => void;
}) {
	const { t } = useTranslation();
	return (
		<button
			type="button"
			className="composer-tool composer-mobile-toggle"
			aria-label={t(holdMode ? "chat.textInput" : "chat.voiceInput")}
			disabled={disabled}
			onClick={onToggle}
		>
			{holdMode ? <Keyboard {...toolIcon} /> : <Mic {...toolIcon} />}
		</button>
	);
}

export function ComposerSendButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
	const { t } = useTranslation();
	return (
		<button
			type="button"
			disabled={disabled}
			onClick={onClick}
			aria-label={t("chat.disabledSend")}
			className="composer-send flex size-[var(--composer-button-size)] shrink-0 items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-on-accent)] transition-colors hover:bg-[var(--color-accent-hover)] focus-visible:bg-[var(--color-accent-hover)] focus-visible:outline-current focus-visible:-outline-offset-4 disabled:cursor-not-allowed disabled:bg-[var(--color-bg-subtle)] disabled:text-[var(--color-text-tertiary)]"
		>
			<ArrowUp {...toolIcon} />
		</button>
	);
}

export function ComposerAddButton({
	containerRef,
	disabled,
	expanded,
	menu,
	onClick,
}: {
	containerRef: RefObject<HTMLDivElement | null>;
	disabled: boolean;
	expanded: boolean | undefined;
	menu: ReactNode;
	onClick: () => void;
}) {
	const { t } = useTranslation();
	return (
		<div ref={containerRef} className="composer-add">
			<button
				type="button"
				className="composer-tool"
				disabled={disabled}
				aria-label={t("chat.attach")}
				aria-expanded={expanded}
				onClick={onClick}
			>
				<Plus {...toolIcon} />
			</button>
			{menu}
		</div>
	);
}
